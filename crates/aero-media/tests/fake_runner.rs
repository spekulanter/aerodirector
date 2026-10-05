//! CapabilityProbe and fixture verification against a scripted fake runner.

use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::time::Duration;

use aero_media::fixtures::{FixtureConfig, H264_FIXTURE, HEVC_MAIN10_FIXTURE, verify_fixtures};
use aero_media::probe::{CapabilityProbe, ENCODE_ROUTES, ProbeConfig};
use aero_media::report::{CapabilityReport, CheckState, FailureKind, RouteState};
use aero_media::runner::{
    Captured, ProcessOutput, ProcessRunner, ProcessSpec, RunError, Termination,
};
use aero_media::sanitize::Sanitizer;
use aero_media::session::Session;

type Responder = Box<dyn Fn(&Call) -> Result<ProcessOutput, RunError>>;

/// A recorded launch, with argv as strings for easy matching.
#[derive(Clone, Debug)]
struct Call {
    program: PathBuf,
    args: Vec<String>,
}

impl Call {
    fn has(&self, a: &str) -> bool {
        self.args.iter().any(|x| x == a)
    }
    fn after(&self, a: &str) -> Option<&str> {
        let i = self.args.iter().position(|x| x == a)?;
        self.args.get(i + 1).map(String::as_str)
    }
    fn last(&self) -> &str {
        self.args.last().map_or("", String::as_str)
    }
    fn input_stem(&self) -> String {
        stem(self.after("-i").unwrap_or(""))
    }
}

fn stem(p: &str) -> String {
    Path::new(p)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
}

struct FakeRunner {
    calls: RefCell<Vec<Call>>,
    respond: Responder,
}

impl FakeRunner {
    fn new(respond: impl Fn(&Call) -> Result<ProcessOutput, RunError> + 'static) -> Self {
        Self {
            calls: RefCell::new(Vec::new()),
            respond: Box::new(respond),
        }
    }
    fn calls(&self) -> Vec<Call> {
        self.calls.borrow().clone()
    }
}

impl ProcessRunner for FakeRunner {
    fn run(&self, spec: &ProcessSpec) -> Result<ProcessOutput, RunError> {
        let call = Call {
            program: spec.program.clone(),
            args: spec
                .args
                .iter()
                .map(|a| a.to_string_lossy().into_owned())
                .collect(),
        };
        self.calls.borrow_mut().push(call.clone());
        (self.respond)(&call)
    }
}

fn out(term: Termination, stdout: &str, stderr: &str) -> Result<ProcessOutput, RunError> {
    Ok(ProcessOutput {
        termination: term,
        stdout: Captured {
            bytes: stdout.as_bytes().to_vec(),
            truncated: false,
        },
        stderr: Captured {
            bytes: stderr.as_bytes().to_vec(),
            truncated: false,
        },
        elapsed: Duration::from_millis(42),
    })
}

fn ok(stdout: &str) -> Result<ProcessOutput, RunError> {
    out(Termination::Exited(0), stdout, "")
}

fn spawn_error(program: &str) -> Result<ProcessOutput, RunError> {
    Err(RunError::Spawn {
        program: program.into(),
        source: std::io::Error::new(std::io::ErrorKind::NotFound, "not found"),
    })
}

const FFMPEG: &str = "/opt/ff/ffmpeg";
const FFPROBE: &str = "/opt/ff/ffprobe";
const WORK: &str = "/tmp/aero-work-1234";

const VERSION: &str = "ffmpeg version 9.0.1-test Copyright (c) 2000-2026\nconfiguration: --enable-gpl --enable-version3\n";
const HWACCELS: &str = "Hardware acceleration methods:\ncuda\nd3d11va\n\n";

fn encoders(names: &[&str]) -> String {
    let mut s = String::from("Encoders:\n V..... = Video\n ------\n");
    for n in names {
        s.push_str(&format!(" V....D {n:<20} test encoder\n"));
    }
    s.push_str(" A....D aac                  AAC\n");
    s
}

fn facts_json(codec: &str, profile: &str, pix_fmt: &str, w: u32, h: u32, frames: u64) -> String {
    format!(
        r#"{{"streams":[{{"codec_name":"{codec}","profile":"{profile}","width":{w},"height":{h},"pix_fmt":"{pix_fmt}","nb_read_frames":"{frames}"}}]}}"#
    )
}

/// Correct ffprobe facts for a route's validation output.
fn good_facts(route_id: &str, w: u32, h: u32, frames: u64) -> String {
    let r = ENCODE_ROUTES
        .iter()
        .find(|r| r.id == route_id)
        .expect("known route");
    let codec = if r.id.starts_with("h264") {
        "h264"
    } else {
        "hevc"
    };
    facts_json(codec, r.expect_profile, r.expect_pix_fmt, w, h, frames)
}

fn framemd5(frames: usize, corrupt: Option<usize>) -> String {
    let mut s = String::from("#format: frame checksums\n#tb 0: 1/30\n");
    for i in 0..frames {
        let hash = if Some(i) == corrupt {
            "ffffffffffffffffffffffffffffffff".to_owned()
        } else {
            format!("{i:032x}")
        };
        s.push_str(&format!("0, {i}, {i}, 1, 1382400, {hash}\n"));
    }
    s
}

fn route_of_encode(c: &Call) -> String {
    stem(c.last())
}

fn probe_config() -> ProbeConfig {
    ProbeConfig {
        ffmpeg: FFMPEG.into(),
        ffprobe: FFPROBE.into(),
        work_dir: WORK.into(),
        timeout: Duration::from_secs(10),
    }
}

/// A mixed machine: some routes pass, others fail in every classified way.
fn mixed_responder(c: &Call) -> Result<ProcessOutput, RunError> {
    if c.program == Path::new(FFPROBE) {
        return match c.input_stem().as_str() {
            "hevc_mf" => ok(&facts_json("hevc", "Main", "yuv420p", 1280, 720, 29)),
            "h264_mf_hw" => ok(&facts_json(
                "h264",
                "Constrained Baseline",
                "yuv420p",
                1280,
                720,
                30,
            )),
            id => ok(&good_facts(id, 1280, 720, 30)),
        };
    }
    if c.has("-version") {
        return ok(VERSION);
    }
    if c.has("-encoders") {
        return ok(&encoders(&[
            "h264_nvenc",
            "hevc_nvenc",
            "h264_qsv",
            "hevc_qsv",
            "h264_amf",
            "h264_mf",
            "hevc_mf",
        ]));
    }
    if c.has("-hwaccels") {
        return ok(HWACCELS);
    }
    if c.has("framemd5") {
        let hw = c.after("-hwaccel").unwrap_or("software");
        let hevc = c.input_stem().starts_with("hevc");
        let corrupt = (hw == "cuda" && hevc).then_some(7);
        return ok(&framemd5(30, corrupt));
    }
    match route_of_encode(c).as_str() {
        "h264_amf" => out(
            Termination::Exited(171),
            "",
            "[h264_amf @ 0x1] DLL amfrt64.dll failed to open\n[AVHWDeviceContext @ 0x2] Failed to create hardware device context\n",
        ),
        "hevc_qsv_main10" => out(Termination::TimedOut, "", "partial"),
        "hevc_qsv" => out(
            Termination::Exited(1),
            "",
            "[hevc_qsv @ 0x1] Error creating a MFX session: -9.\nError while opening encoder\n",
        ),
        "h264_mf_hw" => out(
            Termination::Exited(0),
            "",
            "[h264_mf @ 0x1] MFT name: 'NVIDIA H.264 Encoder MFT'\n",
        ),
        "h264_mf_sw" => out(
            Termination::Exited(0),
            "",
            "[h264_mf @ 0x1] MFT name: 'H264 Encoder MFT'\n",
        ),
        _ => ok(""),
    }
}

fn run_probe(runner: &FakeRunner) -> CapabilityReport {
    let mut sanitizer = Sanitizer::new();
    sanitizer.redact(WORK, "<work>");
    let mut session = Session::new(runner, sanitizer);
    CapabilityProbe::new(&mut session, probe_config()).run(1_700_000_000)
}

fn encode_state<'a>(r: &'a CapabilityReport, id: &str) -> &'a RouteState {
    &r.encode.iter().find(|e| e.route == id).expect(id).state
}

fn decode_state<'a>(r: &'a CapabilityReport, id: &str) -> &'a RouteState {
    &r.decode.iter().find(|e| e.route == id).expect(id).state
}

fn failed_kind(s: &RouteState) -> Option<FailureKind> {
    match s {
        RouteState::ListedButFailed { kind, .. } => Some(*kind),
        _ => None,
    }
}

#[test]
fn mixed_machine_classifies_every_route() {
    let runner = FakeRunner::new(mixed_responder);
    let r = run_probe(&runner);

    assert_eq!(r.schema_version, 1);
    let build = r.ffmpeg.as_ref().expect("ffmpeg build");
    assert!(build.enable_gpl);
    assert_eq!(r.listed_hwaccels, ["cuda", "d3d11va"]);
    assert_eq!(r.encode.len(), ENCODE_ROUTES.len());

    for id in [
        "h264_nvenc",
        "hevc_nvenc",
        "hevc_nvenc_main10",
        "h264_qsv",
        "h264_mf_sw",
    ] {
        assert_eq!(encode_state(&r, id), &RouteState::Validated, "{id}");
    }
    assert_eq!(encode_state(&r, "hevc_amf"), &RouteState::NotListed);
    assert_eq!(
        failed_kind(encode_state(&r, "h264_amf")),
        Some(FailureKind::RuntimeMissing)
    );
    assert_eq!(
        failed_kind(encode_state(&r, "hevc_qsv")),
        Some(FailureKind::DeviceUnavailable)
    );
    assert_eq!(
        failed_kind(encode_state(&r, "hevc_qsv_main10")),
        Some(FailureKind::Timeout)
    );
    // Exit 0 is not enough: output checks catch wrong profile / frame count.
    match encode_state(&r, "hevc_mf") {
        RouteState::ListedButFailed {
            kind: FailureKind::OutputMismatch,
            reason,
        } => assert!(reason.contains("decoded frames"), "{reason}"),
        s => panic!("hevc_mf: {s:?}"),
    }
    match encode_state(&r, "h264_mf_hw") {
        RouteState::ListedButFailed {
            kind: FailureKind::OutputMismatch,
            reason,
        } => assert!(reason.contains("Constrained Baseline"), "{reason}"),
        s => panic!("h264_mf_hw: {s:?}"),
    }
    let mf = r
        .encode
        .iter()
        .find(|e| e.route == "h264_mf_sw")
        .expect("mf");
    assert_eq!(mf.mft.as_deref(), Some("H264 Encoder MFT"));
    assert_eq!(mf.timings.run_ms, Some(42));
    assert_eq!(mf.timings.verify_ms, Some(42));
    assert!(mf.message.contains("works on this PC"));
    let amf = r
        .encode
        .iter()
        .find(|e| e.route == "h264_amf")
        .expect("amf");
    assert!(amf.message.contains("driver or runtime"), "{}", amf.message);

    // Decode: software reference, matching d3d11va, corrupt cuda, unlisted qsv.
    assert_eq!(
        decode_state(&r, "software/h264_8bit"),
        &RouteState::Validated
    );
    assert_eq!(
        decode_state(&r, "d3d11va_0/h264_8bit"),
        &RouteState::Validated
    );
    assert_eq!(decode_state(&r, "cuda/h264_8bit"), &RouteState::Validated);
    assert_eq!(decode_state(&r, "qsv/h264_8bit"), &RouteState::NotListed);
    assert_eq!(
        decode_state(&r, "d3d11va_0/hevc_10bit"),
        &RouteState::Validated
    );
    match decode_state(&r, "cuda/hevc_10bit") {
        RouteState::ListedButFailed {
            kind: FailureKind::OutputMismatch,
            reason,
        } => assert!(reason.contains("frame 7"), "{reason}"),
        s => panic!("cuda hevc: {s:?}"),
    }
    let d = r
        .decode
        .iter()
        .find(|d| d.route == "d3d11va_0/h264_8bit")
        .expect("d3d11va");
    assert_eq!(d.input_route.as_deref(), Some("h264_mf_sw"));
    assert_eq!(d.matches_software, Some(true));
    assert_eq!(d.frames, Some(30));

    // The timed-out encode was never probed.
    let calls = runner.calls();
    assert!(
        !calls
            .iter()
            .any(|c| c.program == Path::new(FFPROBE) && c.input_stem() == "hevc_qsv_main10")
    );
    // The serialized report round-trips.
    let json = serde_json::to_string(&r).expect("json");
    let back: CapabilityReport = serde_json::from_str(&json).expect("parse");
    assert_eq!(back, r);
}

#[test]
fn argv_is_discrete_no_shell_no_overwrite() {
    let runner = FakeRunner::new(mixed_responder);
    run_probe(&runner);
    let calls = runner.calls();
    assert!(!calls.is_empty());
    for c in &calls {
        assert!(
            c.program == Path::new(FFMPEG) || c.program == Path::new(FFPROBE),
            "unexpected program {:?}",
            c.program
        );
        assert!(!c.has("-y"), "{c:?}");
    }
    let encodes: Vec<&Call> = calls.iter().filter(|c| c.has("lavfi")).collect();
    assert_eq!(
        encodes.len(),
        ENCODE_ROUTES.len() - 1,
        "hevc_amf is not listed"
    );
    for c in encodes {
        assert!(c.has("-n"), "{c:?}");
        assert!(
            c.has("testsrc2=size=1280x720:rate=30"),
            "one argv element: {c:?}"
        );
        assert!(Path::new(c.last()).starts_with(WORK), "{c:?}");
        assert_eq!(c.after("-f"), Some("lavfi"));
        assert!(
            c.args.iter().all(|a| !a.contains(' ')),
            "no joined args: {c:?}"
        );
    }
    let mf_sw = calls
        .iter()
        .find(|c| c.has("lavfi") && route_of_encode(c) == "h264_mf_sw")
        .expect("mf sw call");
    assert_eq!(mf_sw.after("-hw_encoding"), Some("0"));
    let mf_hw = calls
        .iter()
        .find(|c| c.has("lavfi") && route_of_encode(c) == "h264_mf_hw")
        .expect("mf hw call");
    assert_eq!(mf_hw.after("-hw_encoding"), Some("1"));
    let main10 = calls
        .iter()
        .find(|c| c.has("lavfi") && route_of_encode(c) == "hevc_nvenc_main10")
        .expect("main10 call");
    assert_eq!(main10.after("-pix_fmt"), Some("p010le"));
    assert_eq!(main10.after("-profile:v"), Some("main10"));
    // Reads of our own outputs are restricted to the file protocol and mov.
    for c in calls.iter().filter(|c| c.has("-i") && !c.has("lavfi")) {
        assert_eq!(c.after("-protocol_whitelist"), Some("file"), "{c:?}");
        assert!(Path::new(c.after("-i").unwrap_or("")).starts_with(WORK));
    }
    // Hardware decodes must download hardware frames, so a silent software
    // fallback cannot pass.
    let adapters: Vec<&str> = calls
        .iter()
        .filter(|c| c.after("-hwaccel") == Some("d3d11va"))
        .filter_map(|c| c.after("-hwaccel_device"))
        .collect();
    assert_eq!(
        adapters,
        ["0", "1", "0", "1"],
        "explicit DXGI adapters per codec"
    );
    for c in calls.iter().filter(|c| c.has("-hwaccel")) {
        assert!(
            c.after("-vf").is_some_and(|f| f.starts_with("hwdownload,")),
            "{c:?}"
        );
    }
}

#[test]
fn missing_ffmpeg_marks_everything_unverified() {
    let runner = FakeRunner::new(|_| spawn_error(FFMPEG));
    let r = run_probe(&runner);
    assert!(r.ffmpeg.is_none());
    assert!(r.notes.iter().any(|n| n.contains("could not be launched")));
    assert!(
        r.encode
            .iter()
            .all(|e| matches!(e.state, RouteState::Unverified { .. }))
    );
    assert!(
        r.decode
            .iter()
            .all(|d| matches!(d.state, RouteState::Unverified { .. }))
    );
    assert_eq!(
        runner.calls().len(),
        1,
        "stops after the first launch failure"
    );
}

#[test]
fn missing_ffprobe_never_validates() {
    let runner = FakeRunner::new(|c| {
        if c.program == Path::new(FFPROBE) {
            spawn_error(FFPROBE)
        } else {
            mixed_responder(c)
        }
    });
    let r = run_probe(&runner);
    assert!(!r.encode.iter().any(|e| e.state.is_validated()));
    match encode_state(&r, "h264_nvenc") {
        RouteState::Unverified { reason } => assert!(reason.contains("ffprobe"), "{reason}"),
        s => panic!("{s:?}"),
    }
    // Without a validated bitstream no decode route can be tested.
    assert!(
        r.decode
            .iter()
            .all(|d| matches!(d.state, RouteState::Unverified { .. }))
    );
}

#[test]
fn unreadable_output_and_bad_probe_json_fail() {
    let runner = FakeRunner::new(|c| {
        if c.program == Path::new(FFPROBE) {
            return match c.input_stem().as_str() {
                "h264_nvenc" => out(Termination::Exited(1), "", "moov atom not found\n"),
                "h264_qsv" => ok("{not json"),
                id => ok(&good_facts(id, 1280, 720, 30)),
            };
        }
        mixed_responder(c)
    });
    let r = run_probe(&runner);
    for id in ["h264_nvenc", "h264_qsv"] {
        assert_eq!(
            failed_kind(encode_state(&r, id)),
            Some(FailureKind::OutputMismatch),
            "{id}"
        );
    }
}

#[test]
fn decode_frame_count_and_failures_are_checked() {
    let runner = FakeRunner::new(|c| {
        if c.has("framemd5") {
            return match c.after("-hwaccel") {
                None => ok(&framemd5(30, None)),
                Some("d3d11va") if c.after("-hwaccel_device") == Some("0") => {
                    ok(&framemd5(29, None))
                }
                Some(_) => out(
                    Termination::Exited(1),
                    "",
                    "Impossible to convert between the formats supported by the filter\nError reinitializing filters!\n",
                ),
            };
        }
        mixed_responder(c)
    });
    let r = run_probe(&runner);
    match decode_state(&r, "d3d11va_0/h264_8bit") {
        RouteState::ListedButFailed {
            kind: FailureKind::OutputMismatch,
            reason,
        } => assert!(reason.contains("29"), "{reason}"),
        s => panic!("{s:?}"),
    }
    assert_eq!(
        failed_kind(decode_state(&r, "cuda/h264_8bit")),
        Some(FailureKind::ToolError)
    );
}

#[test]
fn software_reference_failure_leaves_hardware_unverified() {
    let runner = FakeRunner::new(|c| {
        if c.has("framemd5") && !c.has("-hwaccel") {
            return out(Termination::Exited(1), "", "Invalid data found\n");
        }
        mixed_responder(c)
    });
    let r = run_probe(&runner);
    assert!(matches!(
        decode_state(&r, "software/h264_8bit"),
        RouteState::ListedButFailed { .. }
    ));
    assert!(matches!(
        decode_state(&r, "d3d11va_0/h264_8bit"),
        RouteState::Unverified { .. }
    ));
}

#[test]
fn odd_encoder_listing_still_detects_routes() {
    let runner = FakeRunner::new(|c| {
        if c.has("-encoders") {
            // No header, CRLF, blank lines and junk.
            return ok(
                "\r\n V....D h264_nvenc   NVENC\r\nwarning: something\r\n V....D h264_mf  MF\r\n",
            );
        }
        mixed_responder(c)
    });
    let r = run_probe(&runner);
    assert_eq!(r.listed_encoders, ["h264_mf", "h264_nvenc"]);
    assert_eq!(encode_state(&r, "h264_nvenc"), &RouteState::Validated);
    assert_eq!(encode_state(&r, "hevc_nvenc"), &RouteState::NotListed);
}

#[test]
fn reasons_and_log_are_sanitized() {
    let runner = FakeRunner::new(|c| {
        if c.has("lavfi") && route_of_encode(c) == "h264_nvenc" {
            let msg = format!("Error opening output file {}.\n", c.last());
            return out(Termination::Exited(1), "", &msg);
        }
        mixed_responder(c)
    });
    let mut sanitizer = Sanitizer::new();
    sanitizer.redact(WORK, "<work>");
    let mut session = Session::new(&runner, sanitizer);
    let r = CapabilityProbe::new(&mut session, probe_config()).run(0);
    match encode_state(&r, "h264_nvenc") {
        RouteState::ListedButFailed { reason, .. } => {
            // Path::join uses the platform separator.
            let expected = format!("<work>{}h264_nvenc.mp4", std::path::MAIN_SEPARATOR);
            assert!(reason.contains(&expected), "{reason}");
            assert!(!reason.contains(WORK));
        }
        s => panic!("{s:?}"),
    }
    let log = aero_media::session::render_log(session.log());
    assert!(!log.contains(WORK), "log leaks the work dir");
    assert!(log.contains("<work>"));
    assert!(
        log.contains("\"ffmpeg\""),
        "argv shows the program file name only"
    );
}

// ---------------------------------------------------------------- fixtures

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let p = std::env::temp_dir().join(format!(
            "aero-media-test-{tag}-{}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir(&p).expect("temp dir");
        Self(p)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn manifest(dir: &Path) {
    let m = format!(
        r#"{{"version":1,"fixtures":{{"{H264_FIXTURE}":{{"expected_frame_count":90}},"{HEVC_MAIN10_FIXTURE}":{{"expected_frame_count":90}}}}}}"#
    );
    std::fs::write(dir.join("manifest.json"), m).expect("manifest");
}

fn pts_json(tb: &str, n: i64) -> String {
    let frames: Vec<String> = (0..n)
        .map(|i| format!(r#"{{"pts":{}}}"#, i * 1001))
        .collect();
    format!(
        r#"{{"frames":[{}],"streams":[{{"time_base":"{tb}"}}]}}"#,
        frames.join(",")
    )
}

const VERIFIER: &str = "/opt/oracle/verify_fixture.py";
const PYTHON: &str = "/opt/py/python";

/// A probe report where only `validated` routes passed.
fn probe_with(validated: &[&str]) -> CapabilityReport {
    let validated: Vec<String> = validated.iter().map(|s| (*s).to_owned()).collect();
    let runner = FakeRunner::new(move |c| {
        if c.has("lavfi") && !validated.contains(&route_of_encode(c)) {
            return out(Termination::Exited(1), "", "Error while opening encoder\n");
        }
        mixed_responder(c)
    });
    run_probe(&runner)
}

fn fixture_config(dir: &Path) -> FixtureConfig {
    FixtureConfig {
        ffmpeg: FFMPEG.into(),
        ffprobe: FFPROBE.into(),
        fixtures_dir: dir.to_path_buf(),
        work_dir: WORK.into(),
        verifier: VERIFIER.into(),
        interpreter: Some(PYTHON.into()),
        timeout: Duration::from_secs(120),
    }
}

/// Fixture responder: `oracle` decides the oracle result, `out_tb` the output
/// time base.
fn fixture_responder(
    oracle: fn() -> Result<ProcessOutput, RunError>,
    out_tb: &'static str,
) -> impl Fn(&Call) -> Result<ProcessOutput, RunError> {
    move |c| {
        if c.program == Path::new(PYTHON) {
            return oracle();
        }
        if c.program == Path::new(FFPROBE) {
            let input = c.input_stem();
            if c.has("stream=time_base:frame=pts") {
                let tb = if input.starts_with("fixture-") {
                    out_tb
                } else {
                    "1/30000"
                };
                return ok(&pts_json(tb, 90));
            }
            let id = input.trim_start_matches("fixture-");
            return ok(&good_facts(id, 1920, 1080, 90));
        }
        ok("")
    }
}

fn oracle_pass() -> Result<ProcessOutput, RunError> {
    ok("Verifying x... PASS (1.0s, 90 frames)\nVerification Results: 1 PASSED, 0 FAILED in 1.0s\n")
}

fn oracle_fail() -> Result<ProcessOutput, RunError> {
    out(
        Termination::Exited(1),
        "Verifying x... FAIL (1.0s)\n   [ERROR] Frame #3: sequence error! Expected index 3, got 4\n",
        "",
    )
}

fn oracle_missing() -> Result<ProcessOutput, RunError> {
    spawn_error(PYTHON)
}

fn run_fixtures(
    validated: &[&str],
    dir: &Path,
    responder: impl Fn(&Call) -> Result<ProcessOutput, RunError> + 'static,
) -> (aero_media::report::FixtureReport, Vec<Call>) {
    let report = probe_with(validated);
    let runner = FakeRunner::new(responder);
    let mut session = Session::new(&runner, Sanitizer::new());
    let fx = verify_fixtures(&mut session, &fixture_config(dir), &report.encode);
    (fx, runner.calls())
}

#[test]
fn fixtures_pass_per_validated_in_scope_route() {
    let dir = TempDir::new("pass");
    manifest(&dir.0);
    let (fx, calls) = run_fixtures(
        &[
            "h264_nvenc",
            "hevc_nvenc",
            "hevc_nvenc_main10",
            "h264_mf_sw",
        ],
        &dir.0,
        fixture_responder(oracle_pass, "1/30000"),
    );
    let routes: Vec<&str> = fx.runs.iter().map(|r| r.route.as_str()).collect();
    // 8-bit HEVC is out of scope for the barcode fixtures; failed routes are skipped.
    assert_eq!(routes, ["h264_nvenc", "hevc_nvenc_main10", "h264_mf_sw"]);
    for run in &fx.runs {
        assert_eq!(run.state, CheckState::Passed, "{run:?}");
        assert_eq!(run.pts_identical, Some(true));
        assert_eq!(run.oracle_exit, Some(0));
        assert_eq!(run.expected_frames, Some(90));
    }
    assert_eq!(fx.runs[1].fixture, HEVC_MAIN10_FIXTURE);
    let oracle = calls
        .iter()
        .find(|c| c.program == Path::new(PYTHON))
        .expect("oracle call");
    assert_eq!(
        oracle.args[0], VERIFIER,
        "interpreter runs the configured verifier"
    );
    assert_eq!(oracle.after("-e"), Some(H264_FIXTURE));
    assert!(oracle.has("--skip-sha"));
    let enc = calls
        .iter()
        .find(|c| c.program == Path::new(FFMPEG))
        .expect("encode");
    assert!(enc.has("-n") && !enc.has("-y"));
    assert_eq!(enc.after("-c:a"), Some("copy"));
    assert!(Path::new(enc.last()).starts_with(WORK));
}

#[test]
fn fixture_oracle_fail_and_pts_drift_are_failures() {
    let dir = TempDir::new("fail");
    manifest(&dir.0);
    let (fx, _) = run_fixtures(
        &["h264_nvenc"],
        &dir.0,
        fixture_responder(oracle_fail, "1/30000"),
    );
    match &fx.runs[0].state {
        CheckState::Failed { reason } => assert!(reason.contains("oracle"), "{reason}"),
        s => panic!("{s:?}"),
    }
    assert!(
        fx.runs[0]
            .oracle_summary
            .iter()
            .any(|l| l.contains("sequence error"))
    );

    let (fx, _) = run_fixtures(
        &["h264_nvenc"],
        &dir.0,
        fixture_responder(oracle_pass, "1/90000"),
    );
    match &fx.runs[0].state {
        CheckState::Failed { reason } => {
            assert!(
                reason.contains("time base 1/30000 became 1/90000"),
                "{reason}"
            );
        }
        s => panic!("{s:?}"),
    }
    assert_eq!(fx.runs[0].pts_identical, Some(false));
}

#[test]
fn fixture_oracle_unavailable_is_unverified_not_passed() {
    let dir = TempDir::new("unv");
    manifest(&dir.0);
    let (fx, _) = run_fixtures(
        &["h264_nvenc"],
        &dir.0,
        fixture_responder(oracle_missing, "1/30000"),
    );
    match &fx.runs[0].state {
        CheckState::Unverified { reason } => assert!(reason.contains("oracle"), "{reason}"),
        s => panic!("{s:?}"),
    }
}

#[test]
fn fixture_manifest_missing_is_unverified() {
    let dir = TempDir::new("nomanifest");
    let (fx, calls) = run_fixtures(
        &["h264_nvenc"],
        &dir.0,
        fixture_responder(oracle_pass, "1/30000"),
    );
    assert!(matches!(fx.runs[0].state, CheckState::Unverified { .. }));
    assert!(calls.is_empty(), "nothing runs without a manifest");
}

#[test]
fn fixture_encode_failure_is_failed() {
    let dir = TempDir::new("encfail");
    manifest(&dir.0);
    let (fx, _) = run_fixtures(&["h264_nvenc"], &dir.0, |c| {
        if c.program == Path::new(FFMPEG) {
            out(
                Termination::Exited(1),
                "",
                "InitializeEncoder failed: invalid param (8)\n",
            )
        } else {
            oracle_pass()
        }
    });
    match &fx.runs[0].state {
        CheckState::Failed { reason } => {
            assert!(reason.contains("1080p encode failed"), "{reason}")
        }
        s => panic!("{s:?}"),
    }
}
