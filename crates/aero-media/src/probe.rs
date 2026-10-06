//! Capability probe: an encoder listed by FFmpeg is only a candidate. Each
//! route is validated by a real bounded encode into a fresh work directory,
//! then ffprobe reads the file back and decodes every frame. Hardware decode
//! routes are validated by downloading the hardware frames and comparing
//! their hashes with a software decode of the same bitstream.

use std::collections::BTreeSet;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::parse::{
    self, FrameHash, StreamFacts, parse_device_hints, parse_framemd5, parse_mft_name,
    parse_stream_facts,
};
use crate::report::{
    CapabilityReport, Codec, DecodeResult, EncodeResult, FailureKind, ProbeSettings, REPORT_SCHEMA,
    REPORT_SCHEMA_VERSION, RouteState, Timings, user_message,
};
use crate::runner::{ProcessOutput, ProcessSpec, Termination};
use crate::session::{Session, millis};

pub const PROBE_WIDTH: u32 = 1280;
pub const PROBE_HEIGHT: u32 = 720;
pub const PROBE_RATE: &str = "30";
pub const PROBE_FRAMES: u64 = 30;
/// VIDEO_ENGINE.md: each bounded probe must finish within 10 s.
pub const DEFAULT_PROBE_TIMEOUT: Duration = Duration::from_secs(10);

/// One encode route to validate.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct EncodeRoute {
    pub id: &'static str,
    pub label: &'static str,
    pub encoder: &'static str,
    pub codec: Codec,
    pub bit_depth: u8,
    pub pix_fmt: &'static str,
    /// Encoder options, including the requested profile.
    pub options: &'static [&'static str],
    pub expect_profile: &'static str,
    pub expect_pix_fmt: &'static str,
}

const H264_HIGH: &[&str] = &["-profile:v", "high"];
const HEVC_MAIN: &[&str] = &["-profile:v", "main"];
const HEVC_MAIN10: &[&str] = &["-profile:v", "main10"];

/// Routes from the SP-02 brief. `h264_mf` has no named profiles; 100 is
/// `AV_PROFILE_H264_HIGH`.
pub const ENCODE_ROUTES: &[EncodeRoute] = &[
    EncodeRoute {
        id: "h264_nvenc",
        label: "H.264 (NVIDIA NVENC)",
        encoder: "h264_nvenc",
        codec: Codec::H264,
        bit_depth: 8,
        pix_fmt: "yuv420p",
        options: H264_HIGH,
        expect_profile: "High",
        expect_pix_fmt: "yuv420p",
    },
    EncodeRoute {
        id: "hevc_nvenc",
        label: "HEVC 8-bit (NVIDIA NVENC)",
        encoder: "hevc_nvenc",
        codec: Codec::Hevc,
        bit_depth: 8,
        pix_fmt: "yuv420p",
        options: HEVC_MAIN,
        expect_profile: "Main",
        expect_pix_fmt: "yuv420p",
    },
    EncodeRoute {
        id: "hevc_nvenc_main10",
        label: "HEVC 10-bit (NVIDIA NVENC)",
        encoder: "hevc_nvenc",
        codec: Codec::Hevc,
        bit_depth: 10,
        pix_fmt: "p010le",
        options: HEVC_MAIN10,
        expect_profile: "Main 10",
        expect_pix_fmt: "yuv420p10le",
    },
    EncodeRoute {
        id: "h264_qsv",
        label: "H.264 (Intel Quick Sync)",
        encoder: "h264_qsv",
        codec: Codec::H264,
        bit_depth: 8,
        pix_fmt: "nv12",
        options: H264_HIGH,
        expect_profile: "High",
        expect_pix_fmt: "yuv420p",
    },
    EncodeRoute {
        id: "hevc_qsv",
        label: "HEVC 8-bit (Intel Quick Sync)",
        encoder: "hevc_qsv",
        codec: Codec::Hevc,
        bit_depth: 8,
        pix_fmt: "nv12",
        options: HEVC_MAIN,
        expect_profile: "Main",
        expect_pix_fmt: "yuv420p",
    },
    EncodeRoute {
        id: "hevc_qsv_main10",
        label: "HEVC 10-bit (Intel Quick Sync)",
        encoder: "hevc_qsv",
        codec: Codec::Hevc,
        bit_depth: 10,
        pix_fmt: "p010le",
        options: HEVC_MAIN10,
        expect_profile: "Main 10",
        expect_pix_fmt: "yuv420p10le",
    },
    EncodeRoute {
        id: "h264_amf",
        label: "H.264 (AMD AMF)",
        encoder: "h264_amf",
        codec: Codec::H264,
        bit_depth: 8,
        pix_fmt: "nv12",
        options: H264_HIGH,
        expect_profile: "High",
        expect_pix_fmt: "yuv420p",
    },
    EncodeRoute {
        id: "hevc_amf",
        label: "HEVC 8-bit (AMD AMF)",
        encoder: "hevc_amf",
        codec: Codec::Hevc,
        bit_depth: 8,
        pix_fmt: "nv12",
        options: HEVC_MAIN,
        expect_profile: "Main",
        expect_pix_fmt: "yuv420p",
    },
    EncodeRoute {
        id: "h264_mf_hw",
        label: "H.264 (Windows Media Foundation, hardware)",
        encoder: "h264_mf",
        codec: Codec::H264,
        bit_depth: 8,
        pix_fmt: "nv12",
        options: &["-hw_encoding", "1", "-profile:v", "100"],
        expect_profile: "High",
        expect_pix_fmt: "yuv420p",
    },
    EncodeRoute {
        id: "h264_mf_sw",
        label: "H.264 (Windows Media Foundation, software)",
        encoder: "h264_mf",
        codec: Codec::H264,
        bit_depth: 8,
        pix_fmt: "nv12",
        options: &["-hw_encoding", "0", "-profile:v", "100"],
        expect_profile: "High",
        expect_pix_fmt: "yuv420p",
    },
    EncodeRoute {
        id: "hevc_mf",
        label: "HEVC 8-bit (Windows Media Foundation)",
        encoder: "hevc_mf",
        codec: Codec::Hevc,
        bit_depth: 8,
        pix_fmt: "nv12",
        options: &[],
        expect_profile: "Main",
        expect_pix_fmt: "yuv420p",
    },
];

/// One decode route. `hwaccel: None` is the software decoder.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DecodeRoute {
    pub id: &'static str,
    pub label: &'static str,
    /// (`-hwaccel`, `-hwaccel_output_format`).
    pub hwaccel: Option<(&'static str, &'static str)>,
    /// `-hwaccel_device`; an explicit DXGI adapter index makes FFmpeg log the
    /// adapter it opened.
    pub device: Option<&'static str>,
}

pub const DECODE_ROUTES: &[DecodeRoute] = &[
    DecodeRoute {
        id: "software",
        label: "software decoding",
        hwaccel: None,
        device: None,
    },
    DecodeRoute {
        id: "d3d11va_0",
        label: "D3D11VA hardware decoding (adapter 0)",
        hwaccel: Some(("d3d11va", "d3d11")),
        device: Some("0"),
    },
    DecodeRoute {
        id: "d3d11va_1",
        label: "D3D11VA hardware decoding (adapter 1)",
        hwaccel: Some(("d3d11va", "d3d11")),
        device: Some("1"),
    },
    DecodeRoute {
        id: "cuda",
        label: "CUDA (NVDEC) hardware decoding",
        hwaccel: Some(("cuda", "cuda")),
        device: None,
    },
    DecodeRoute {
        id: "qsv",
        label: "Quick Sync hardware decoding",
        hwaccel: Some(("qsv", "qsv")),
        device: None,
    },
];

/// Bitstreams decoded by every decode route, with the encode routes that may
/// supply them in preference order (software baseline first).
const DECODE_INPUTS: &[(Codec, u8, &str, &[&str])] = &[
    (
        Codec::H264,
        8,
        "nv12",
        &[
            "h264_mf_sw",
            "h264_nvenc",
            "h264_qsv",
            "h264_amf",
            "h264_mf_hw",
        ],
    ),
    (
        Codec::Hevc,
        10,
        "p010le",
        &["hevc_nvenc_main10", "hevc_qsv_main10"],
    ),
];

#[derive(Clone, Debug)]
pub struct ProbeConfig {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
    /// Fresh, empty, caller-owned directory; every output goes here.
    pub work_dir: PathBuf,
    pub timeout: Duration,
}

/// Restricted input options (SECURITY.md): file protocol only, forced
/// demuxer.
pub fn input_args(path: &Path) -> Vec<OsString> {
    vec![
        "-protocol_whitelist".into(),
        "file".into(),
        "-f".into(),
        "mov".into(),
        "-i".into(),
        path.as_os_str().to_owned(),
    ]
}

const FFMPEG_PREAMBLE: &[&str] = &["-hide_banner", "-nostdin", "-nostats"];

/// argv for the tiny validation encode. `-n`: never overwrite.
pub fn encode_args(route: &EncodeRoute, output: &Path) -> Vec<OsString> {
    let source = format!("testsrc2=size={PROBE_WIDTH}x{PROBE_HEIGHT}:rate={PROBE_RATE}");
    let mut a: Vec<OsString> = FFMPEG_PREAMBLE.iter().map(Into::into).collect();
    a.extend(
        [
            "-loglevel",
            "verbose",
            "-n",
            "-f",
            "lavfi",
            "-i",
            &source,
            "-frames:v",
            &PROBE_FRAMES.to_string(),
            "-an",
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

pub fn ffprobe_facts_args(file: &Path) -> Vec<OsString> {
    let mut a: Vec<OsString> = ["-hide_banner", "-v", "error"]
        .iter()
        .map(Into::into)
        .collect();
    a.extend(input_args(file));
    a.extend(
        [
            "-count_frames",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=codec_name,profile,pix_fmt,width,height,nb_read_frames",
            "-of",
            "json",
        ]
        .iter()
        .map(Into::into),
    );
    a
}

/// argv that decodes `input` and prints per-frame MD5s of `pix_fmt` frames.
/// With a hwaccel, `hwdownload` fails unless frames really are hardware
/// frames, so a silent software fallback cannot pass.
pub fn decode_args(input: &Path, route: &DecodeRoute, pix_fmt: &str) -> Vec<OsString> {
    let mut a: Vec<OsString> = FFMPEG_PREAMBLE.iter().map(Into::into).collect();
    a.extend(["-loglevel", "verbose"].iter().map(Into::into));
    let filter = match route.hwaccel {
        Some((accel, out_fmt)) => {
            a.extend(["-hwaccel", accel].iter().map(Into::into));
            if let Some(device) = route.device {
                a.extend(["-hwaccel_device", device].iter().map(Into::into));
            }
            a.extend(["-hwaccel_output_format", out_fmt].iter().map(Into::into));
            format!("hwdownload,format={pix_fmt}")
        }
        None => format!("format={pix_fmt}"),
    };
    a.extend(input_args(input));
    a.extend(
        ["-map", "0:v:0", "-vf", &filter, "-f", "framemd5", "-"]
            .iter()
            .map(Into::into),
    );
    a
}

/// Classifies a failed FFmpeg run from its stderr.
pub fn classify_failure(stderr: &str) -> FailureKind {
    let s = stderr.to_ascii_lowercase();
    let any = |needles: &[&str]| needles.iter().any(|n| s.contains(n));
    if any(&[
        "amfrt64.dll",
        "cannot load nvcuda.dll",
        "cannot load nvencodeapi",
        "could not dynamically load",
        "failed to load library",
        ".dll failed to open",
    ]) {
        FailureKind::RuntimeMissing
    } else if any(&[
        "no nvenc capable devices",
        "no capable devices found",
        "cuda_error_no_device",
        "error creating a mfx session",
        "device creation failed",
        "failed to create direct3d device",
        "failed to create d3d11 device",
        "no device available",
        "failed setting up hardware",
        "device setup failed",
    ]) {
        FailureKind::DeviceUnavailable
    } else if any(&[
        "not supported",
        "unsupported",
        "does not support",
        "doesn't support",
        "invalid param",
        "no valid profile",
    ]) {
        FailureKind::Unsupported
    } else {
        FailureKind::ToolError
    }
}

/// Short human-readable diagnosis: the error-looking lines of `stderr`.
pub fn summarize_stderr(stderr: &str) -> String {
    const KEYS: &[&str] = &[
        "error",
        "failed",
        "cannot",
        "unable",
        "not supported",
        "unsupported",
        "invalid",
        "no capable",
        "no nvenc",
    ];
    let mut picked: Vec<String> = Vec::new();
    for line in stderr.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let lower = line.to_ascii_lowercase();
        if KEYS.iter().any(|k| lower.contains(k)) {
            let short: String = line.chars().take(240).collect();
            if !picked.contains(&short) {
                picked.push(short);
            }
        }
        if picked.len() == 4 {
            break;
        }
    }
    if picked.is_empty() {
        let tail: Vec<&str> = stderr
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .collect();
        picked = tail
            .iter()
            .skip(tail.len().saturating_sub(3))
            .map(|l| l.chars().take(240).collect())
            .collect();
    }
    if picked.is_empty() {
        "no diagnostic output".to_owned()
    } else {
        picked.join(" | ")
    }
}

/// Compares ffprobe facts with what the route requested.
pub fn check_encode_facts(
    route: &EncodeRoute,
    facts: &StreamFacts,
    width: u32,
    height: u32,
    frames: u64,
) -> Result<(), String> {
    let codec = match route.codec {
        Codec::H264 => "h264",
        Codec::Hevc => "hevc",
    };
    let mut problems = Vec::new();
    let mut expect = |what: &str, got: Option<String>, want: String| {
        if got.as_deref() != Some(want.as_str()) {
            problems.push(format!("{what} {got:?}, expected {want:?}"));
        }
    };
    expect("codec", facts.codec_name.clone(), codec.to_owned());
    expect(
        "profile",
        facts.profile.clone(),
        route.expect_profile.to_owned(),
    );
    expect(
        "pix_fmt",
        facts.pix_fmt.clone(),
        route.expect_pix_fmt.to_owned(),
    );
    expect(
        "width",
        facts.width.map(|w| w.to_string()),
        width.to_string(),
    );
    expect(
        "height",
        facts.height.map(|h| h.to_string()),
        height.to_string(),
    );
    expect(
        "decoded frames",
        facts.frames.map(|f| f.to_string()),
        frames.to_string(),
    );
    if problems.is_empty() {
        Ok(())
    } else {
        Err(problems.join("; "))
    }
}

/// Probe state shared between the encode and decode phases.
pub struct CapabilityProbe<'s, 'r> {
    session: &'s mut Session<'r>,
    config: ProbeConfig,
}

struct Inventory {
    build: Option<parse::FfmpegBuild>,
    encoders: BTreeSet<String>,
    hwaccels: BTreeSet<String>,
}

impl<'s, 'r> CapabilityProbe<'s, 'r> {
    pub fn new(session: &'s mut Session<'r>, config: ProbeConfig) -> Self {
        Self { session, config }
    }

    fn ffmpeg(&self, args: Vec<OsString>, timeout: Duration) -> ProcessSpec {
        ProcessSpec::new(&self.config.ffmpeg, timeout).args(args)
    }

    fn reason(&self, text: &str) -> String {
        self.session.sanitize(text)
    }

    /// Failure state for a process that did not exit 0.
    fn failed_run(&self, out: &ProcessOutput, timeout: Duration) -> RouteState {
        let stderr = out.stderr.text();
        match out.termination {
            Termination::TimedOut => RouteState::ListedButFailed {
                kind: FailureKind::Timeout,
                reason: format!(
                    "did not finish within {} ms and was killed",
                    millis(timeout)
                ),
            },
            Termination::Signaled => RouteState::ListedButFailed {
                kind: FailureKind::ToolError,
                reason: "terminated by a signal".to_owned(),
            },
            Termination::Exited(code) => RouteState::ListedButFailed {
                kind: classify_failure(&stderr),
                reason: self.reason(&format!("exit {code}: {}", summarize_stderr(&stderr))),
            },
        }
    }

    /// Runs the whole probe. Validated encode outputs stay in the work
    /// directory, which the caller owns and removes.
    pub fn run(mut self, generated_at_unix_s: u64) -> CapabilityReport {
        let timeout = self.config.timeout;
        let mut report = CapabilityReport {
            schema: REPORT_SCHEMA.to_owned(),
            schema_version: REPORT_SCHEMA_VERSION,
            generated_at_unix_s,
            tool_version: env!("CARGO_PKG_VERSION").to_owned(),
            ffmpeg: None,
            probe: ProbeSettings {
                input: format!("lavfi testsrc2 {PROBE_WIDTH}x{PROBE_HEIGHT}"),
                width: PROBE_WIDTH,
                height: PROBE_HEIGHT,
                frame_rate: format!("{PROBE_RATE}/1"),
                frames: PROBE_FRAMES,
                timeout_ms: millis(timeout),
            },
            listed_hwaccels: Vec::new(),
            listed_encoders: Vec::new(),
            encode: Vec::new(),
            decode: Vec::new(),
            fixtures: None,
            notes: Vec::new(),
        };

        // Inventory. A launch failure here means nothing below can run.
        let inv = match self.inventory(timeout) {
            Ok(inv) => inv,
            Err(reason) => {
                report.notes.push(reason.clone());
                report.encode = ENCODE_ROUTES
                    .iter()
                    .map(|r| self.encode_result(r, unverified(&reason), Timings::default()))
                    .collect();
                report.decode = decode_all_unverified(&reason);
                return report;
            }
        };
        report.ffmpeg = inv.build;
        report.listed_hwaccels = inv.hwaccels.iter().cloned().collect();
        report.listed_encoders = ENCODE_ROUTES
            .iter()
            .map(|r| r.encoder)
            .filter(|e| inv.encoders.contains(*e))
            .collect::<BTreeSet<_>>()
            .into_iter()
            .map(str::to_owned)
            .collect();

        for route in ENCODE_ROUTES {
            let result = if inv.encoders.contains(route.encoder) {
                self.validate_encode(route)
            } else {
                self.encode_result(route, RouteState::NotListed, Timings::default())
            };
            report.encode.push(result);
        }
        report.decode = self.validate_decodes(&report.encode, &inv.hwaccels);
        report
    }

    fn inventory(&mut self, timeout: Duration) -> Result<Inventory, String> {
        let mut texts = Vec::new();
        for flag in ["-version", "-encoders", "-hwaccels"] {
            let spec = self.ffmpeg(vec!["-hide_banner".into(), flag.into()], timeout);
            match self.session.run(&format!("inventory {flag}"), &spec) {
                Ok(out) if out.success() => texts.push(out.stdout.text()),
                Ok(out) => {
                    return Err(self.reason(&format!(
                        "ffmpeg {flag} failed ({:?}): {}",
                        out.termination,
                        summarize_stderr(&out.stderr.text())
                    )));
                }
                Err(e) => return Err(self.reason(&format!("FFmpeg could not be launched: {e}"))),
            }
        }
        Ok(Inventory {
            build: parse::parse_version(&texts[0]),
            encoders: parse::parse_encoders(&texts[1])
                .into_iter()
                .filter(|(_, e)| e.kind == 'V')
                .map(|(n, _)| n)
                .collect(),
            hwaccels: parse::parse_hwaccels(&texts[2]),
        })
    }

    fn encode_result(
        &self,
        route: &EncodeRoute,
        state: RouteState,
        timings: Timings,
    ) -> EncodeResult {
        EncodeResult {
            route: route.id.to_owned(),
            encoder: route.encoder.to_owned(),
            codec: route.codec,
            bit_depth: route.bit_depth,
            requested_pix_fmt: route.pix_fmt.to_owned(),
            requested_profile: route.expect_profile.to_owned(),
            message: user_message(route.label, &state),
            state,
            timings,
            observed: None,
            mft: None,
            devices: Vec::new(),
        }
    }

    pub fn encode_output(&self, route: &EncodeRoute) -> PathBuf {
        self.config.work_dir.join(format!("{}.mp4", route.id))
    }

    fn validate_encode(&mut self, route: &EncodeRoute) -> EncodeResult {
        let timeout = self.config.timeout;
        let output = self.encode_output(route);
        let spec = self.ffmpeg(encode_args(route, &output), timeout);
        let mut timings = Timings::default();
        let out = match self.session.run(&format!("encode {}", route.id), &spec) {
            Ok(out) => out,
            Err(e) => {
                let state = unverified(&self.reason(&format!("FFmpeg could not be launched: {e}")));
                return self.encode_result(route, state, timings);
            }
        };
        timings.run_ms = Some(millis(out.elapsed));
        let stderr = out.stderr.text();
        let mft = parse_mft_name(&stderr);
        let devices = parse_device_hints(&stderr);
        let finish = |this: &Self, state, timings, observed| {
            let mut r = this.encode_result(route, state, timings);
            r.observed = observed;
            r.mft = mft.clone();
            r.devices = devices.clone();
            r
        };
        if !out.success() {
            let state = self.failed_run(&out, timeout);
            return finish(self, state, timings, None);
        }
        let probe =
            ProcessSpec::new(&self.config.ffprobe, timeout).args(ffprobe_facts_args(&output));
        let pout = match self.session.run(&format!("verify {}", route.id), &probe) {
            Ok(p) => p,
            Err(e) => {
                let state = unverified(&self.reason(&format!(
                    "encode exited 0 but ffprobe could not be launched: {e}"
                )));
                return finish(self, state, timings, None);
            }
        };
        timings.verify_ms = Some(millis(pout.elapsed));
        if !pout.success() {
            let state = match pout.termination {
                Termination::TimedOut => unverified(&format!(
                    "encode exited 0 but ffprobe did not finish within {} ms",
                    millis(timeout)
                )),
                _ => RouteState::ListedButFailed {
                    kind: FailureKind::OutputMismatch,
                    reason: self.reason(&format!(
                        "encode exited 0 but ffprobe could not read the output: {}",
                        summarize_stderr(&pout.stderr.text())
                    )),
                },
            };
            return finish(self, state, timings, None);
        }
        let facts = match parse_stream_facts(&pout.stdout.text()) {
            Ok(f) => f,
            Err(e) => {
                let state = RouteState::ListedButFailed {
                    kind: FailureKind::OutputMismatch,
                    reason: format!("encode exited 0 but {e}"),
                };
                return finish(self, state, timings, None);
            }
        };
        let state = match check_encode_facts(route, &facts, PROBE_WIDTH, PROBE_HEIGHT, PROBE_FRAMES)
        {
            Ok(()) => RouteState::Validated,
            Err(problems) => RouteState::ListedButFailed {
                kind: FailureKind::OutputMismatch,
                reason: format!("encode exited 0 but output check failed: {problems}"),
            },
        };
        finish(self, state, timings, Some(facts))
    }

    fn validate_decodes(
        &mut self,
        encodes: &[EncodeResult],
        hwaccels: &BTreeSet<String>,
    ) -> Vec<DecodeResult> {
        let timeout = self.config.timeout;
        let mut results = Vec::new();
        for (codec, depth, pix_fmt, prefs) in DECODE_INPUTS {
            let input_route = prefs.iter().copied().find(|id| {
                encodes
                    .iter()
                    .any(|e| e.route == *id && e.state.is_validated())
            });
            let Some(input_route) = input_route else {
                let reason = format!(
                    "no validated encode route produced a {codec:?} {depth}-bit test bitstream"
                );
                for route in DECODE_ROUTES {
                    results.push(decode_result(
                        route,
                        *codec,
                        *depth,
                        None,
                        unverified(&reason),
                    ));
                }
                continue;
            };
            let input = self.config.work_dir.join(format!("{input_route}.mp4"));
            let mut reference: Option<Vec<FrameHash>> = None;
            for route in DECODE_ROUTES {
                let mut r = decode_result(
                    route,
                    *codec,
                    *depth,
                    Some(input_route),
                    RouteState::NotListed,
                );
                if let Some((accel, _)) = route.hwaccel {
                    if !hwaccels.contains(accel) {
                        set_state(&mut r, route, RouteState::NotListed);
                        results.push(r);
                        continue;
                    }
                    if reference.is_none() {
                        set_state(
                            &mut r,
                            route,
                            unverified("the software reference decode did not validate"),
                        );
                        results.push(r);
                        continue;
                    }
                }
                let spec = self.ffmpeg(decode_args(&input, route, pix_fmt), timeout);
                let label = format!("decode {}", r.route);
                let out = match self.session.run(&label, &spec) {
                    Ok(out) => out,
                    Err(e) => {
                        let s =
                            unverified(&self.reason(&format!("FFmpeg could not be launched: {e}")));
                        set_state(&mut r, route, s);
                        results.push(r);
                        continue;
                    }
                };
                r.timings.run_ms = Some(millis(out.elapsed));
                r.devices = parse_device_hints(&out.stderr.text());
                if !out.success() {
                    let s = self.failed_run(&out, timeout);
                    set_state(&mut r, route, s);
                    results.push(r);
                    continue;
                }
                let hashes = match parse_framemd5(&out.stdout.text()) {
                    Ok(h) => h,
                    Err(e) => {
                        set_state(
                            &mut r,
                            route,
                            RouteState::ListedButFailed {
                                kind: FailureKind::OutputMismatch,
                                reason: e,
                            },
                        );
                        results.push(r);
                        continue;
                    }
                };
                r.frames = Some(u64::try_from(hashes.len()).unwrap_or(u64::MAX));
                let state = if r.frames != Some(PROBE_FRAMES) {
                    RouteState::ListedButFailed {
                        kind: FailureKind::OutputMismatch,
                        reason: format!("decoded {} frames, expected {PROBE_FRAMES}", hashes.len()),
                    }
                } else {
                    match &reference {
                        None => {
                            reference = Some(hashes);
                            RouteState::Validated
                        }
                        Some(reference) => {
                            let mismatch = first_mismatch(reference, &hashes);
                            r.matches_software = Some(mismatch.is_none());
                            match mismatch {
                                None => RouteState::Validated,
                                Some(i) => RouteState::ListedButFailed {
                                    kind: FailureKind::OutputMismatch,
                                    reason: format!(
                                        "frame {i} differs from the software decode of the same bitstream"
                                    ),
                                },
                            }
                        }
                    }
                };
                set_state(&mut r, route, state);
                results.push(r);
            }
        }
        results
    }
}

fn decode_all_unverified(reason: &str) -> Vec<DecodeResult> {
    let mut v = Vec::new();
    for (codec, depth, _, _) in DECODE_INPUTS {
        for route in DECODE_ROUTES {
            v.push(decode_result(
                route,
                *codec,
                *depth,
                None,
                unverified(reason),
            ));
        }
    }
    v
}

fn first_mismatch(a: &[FrameHash], b: &[FrameHash]) -> Option<usize> {
    if let Some(i) = a.iter().zip(b).position(|(x, y)| x != y) {
        return Some(i);
    }
    (a.len() != b.len()).then(|| a.len().min(b.len()))
}

fn unverified(reason: &str) -> RouteState {
    RouteState::Unverified {
        reason: reason.to_owned(),
    }
}

fn decode_label(route: &DecodeRoute, codec: Codec, depth: u8) -> String {
    let c = match codec {
        Codec::H264 => "H.264",
        Codec::Hevc => "HEVC",
    };
    format!("{c} {depth}-bit {}", route.label)
}

fn set_state(r: &mut DecodeResult, route: &DecodeRoute, state: RouteState) {
    r.message = user_message(&decode_label(route, r.codec, r.bit_depth), &state);
    r.state = state;
}

fn decode_result(
    route: &DecodeRoute,
    codec: Codec,
    depth: u8,
    input_route: Option<&str>,
    state: RouteState,
) -> DecodeResult {
    let codec_id = match codec {
        Codec::H264 => "h264",
        Codec::Hevc => "hevc",
    };
    DecodeResult {
        route: format!("{}/{codec_id}_{depth}bit", route.id),
        hwaccel: route.hwaccel.map(|h| h.0.to_owned()),
        device: route.device.map(str::to_owned),
        codec,
        bit_depth: depth,
        input_route: input_route.map(str::to_owned),
        message: user_message(&decode_label(route, codec, depth), &state),
        state,
        timings: Timings::default(),
        frames: None,
        matches_software: None,
        devices: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failure_classification() {
        use FailureKind::*;
        let cases = [
            (
                "[h264_amf @ 0x] DLL amfrt64.dll failed to open",
                RuntimeMissing,
            ),
            ("Cannot load nvcuda.dll", RuntimeMissing),
            (
                "[h264_nvenc @ 0x] No NVENC capable devices found",
                DeviceUnavailable,
            ),
            ("Error creating a MFX session: -9.", DeviceUnavailable),
            ("Device creation failed: -12.", DeviceUnavailable),
            ("[hevc_nvenc @ 0x] 10 bit encode not supported", Unsupported),
            (
                "InitializeEncoder failed: invalid param (8): Invalid Level.",
                Unsupported,
            ),
            ("Error submitting video frame to the encoder", ToolError),
            ("", ToolError),
        ];
        for (text, want) in cases {
            assert_eq!(classify_failure(text), want, "{text}");
        }
    }

    #[test]
    fn stderr_summary_picks_error_lines() {
        let s = summarize_stderr(
            "[info] Stream mapping:\n[h264_amf] DLL amfrt64.dll failed to open\n\
             [h264_amf] DLL amfrt64.dll failed to open\nError while opening encoder\nmore\n",
        );
        assert_eq!(
            s,
            "[h264_amf] DLL amfrt64.dll failed to open | Error while opening encoder"
        );
        assert_eq!(summarize_stderr("a\nb\nc\nd\n"), "b | c | d");
        assert_eq!(summarize_stderr("  \n"), "no diagnostic output");
        let long = format!("error {}", "x".repeat(1000));
        assert_eq!(summarize_stderr(&long).chars().count(), 240);
    }

    #[test]
    fn facts_check_reports_every_mismatch() {
        let route = ENCODE_ROUTES
            .iter()
            .find(|r| r.id == "hevc_nvenc_main10")
            .expect("route");
        let good = StreamFacts {
            codec_name: Some("hevc".into()),
            profile: Some("Main 10".into()),
            pix_fmt: Some("yuv420p10le".into()),
            width: Some(1280),
            height: Some(720),
            frames: Some(30),
        };
        assert_eq!(check_encode_facts(route, &good, 1280, 720, 30), Ok(()));
        let bad = StreamFacts {
            profile: Some("Main".into()),
            pix_fmt: Some("yuv420p".into()),
            frames: None,
            ..good
        };
        let err = check_encode_facts(route, &bad, 1280, 720, 30).expect_err("mismatch");
        assert!(
            err.contains("profile") && err.contains("pix_fmt") && err.contains("decoded frames"),
            "{err}"
        );
    }

    #[test]
    fn route_table_is_consistent() {
        let mut ids = BTreeSet::new();
        for r in ENCODE_ROUTES {
            assert!(ids.insert(r.id), "duplicate route {}", r.id);
            let ten_bit = r.pix_fmt == "p010le";
            assert_eq!(ten_bit, r.bit_depth == 10, "{}", r.id);
            assert_eq!(ten_bit, r.expect_profile == "Main 10", "{}", r.id);
        }
        assert_eq!(ENCODE_ROUTES.len(), 11);
    }
}
