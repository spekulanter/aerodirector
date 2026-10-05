//! Schema-versioned capability report (ADR 0012: measured capabilities).

use serde::{Deserialize, Serialize};

use crate::parse::{FfmpegBuild, StreamFacts};

pub const REPORT_SCHEMA: &str = "aerodirector.capability_report";
/// Bump on any breaking change to the serialized shape.
pub const REPORT_SCHEMA_VERSION: u32 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Codec {
    H264,
    Hevc,
}

/// Why a listed route failed. Drives the user-facing message.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FailureKind {
    /// A vendor runtime/DLL is absent (for example AMF without an AMD driver).
    RuntimeMissing,
    /// The runtime loaded but no usable device/session was available.
    DeviceUnavailable,
    /// The device rejected this profile, pixel format or size.
    Unsupported,
    /// The probe exceeded its time budget and was killed.
    Timeout,
    /// FFmpeg failed for another reason.
    ToolError,
    /// FFmpeg reported success but the output did not match the request.
    OutputMismatch,
}

/// Outcome of one route probe.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum RouteState {
    /// A real encode (or decode) ran and its output was verified.
    Validated,
    /// Listed by FFmpeg, executed, and failed.
    ListedButFailed { kind: FailureKind, reason: String },
    /// Not compiled into this FFmpeg build.
    NotListed,
    /// Not executed or not checkable; never counts as a pass.
    Unverified { reason: String },
}

impl RouteState {
    pub fn is_validated(&self) -> bool {
        matches!(self, RouteState::Validated)
    }
}

/// User-facing one-liner for a route state.
pub fn user_message(label: &str, state: &RouteState) -> String {
    match state {
        RouteState::Validated => format!("{label} works on this PC."),
        RouteState::NotListed => {
            format!("{label} is not included in this FFmpeg build.")
        }
        RouteState::Unverified { .. } => {
            format!("{label} has not been tested yet, so it is not offered.")
        }
        RouteState::ListedButFailed { kind, .. } => {
            let why = match kind {
                FailureKind::RuntimeMissing => {
                    "the vendor driver or runtime it needs is not installed"
                }
                FailureKind::DeviceUnavailable => "no compatible graphics device was available",
                FailureKind::Unsupported => {
                    "the graphics hardware does not support this format or profile"
                }
                FailureKind::Timeout => "the test did not finish in time",
                FailureKind::ToolError => "the test encode failed",
                FailureKind::OutputMismatch => "the test file did not match the requested format",
            };
            format!("{label} is unavailable on this PC: {why}.")
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Timings {
    /// Wall time of the encode or decode process, milliseconds.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run_ms: Option<u64>,
    /// Wall time of the ffprobe verification, milliseconds.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub verify_ms: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct EncodeResult {
    pub route: String,
    pub encoder: String,
    pub codec: Codec,
    pub bit_depth: u8,
    pub requested_pix_fmt: String,
    pub requested_profile: String,
    #[serde(flatten)]
    pub state: RouteState,
    pub message: String,
    pub timings: Timings,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub observed: Option<StreamFacts>,
    /// Media Foundation transform actually activated (`*_mf` only).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mft: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub devices: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DecodeResult {
    pub route: String,
    /// `None` for the software decoder.
    pub hwaccel: Option<String>,
    /// `-hwaccel_device` argument (D3D11VA: DXGI adapter index).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
    pub codec: Codec,
    pub bit_depth: u8,
    /// Encode route whose output was decoded.
    pub input_route: Option<String>,
    #[serde(flatten)]
    pub state: RouteState,
    pub message: String,
    pub timings: Timings,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub frames: Option<u64>,
    /// True when every hardware-downloaded frame hash equals the software
    /// decode of the same bitstream.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matches_software: Option<bool>,
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub devices: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProbeSettings {
    pub input: String,
    pub width: u32,
    pub height: u32,
    pub frame_rate: String,
    pub frames: u64,
    pub timeout_ms: u64,
}

/// Fixture oracle outcome for one route.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum CheckState {
    Passed,
    Failed { reason: String },
    Unverified { reason: String },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FixtureRun {
    pub route: String,
    pub fixture: String,
    #[serde(flatten)]
    pub state: CheckState,
    pub encode_ms: Option<u64>,
    pub expected_frames: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub observed: Option<StreamFacts>,
    /// Output video PTS list and time base identical to the source's.
    pub pts_identical: Option<bool>,
    /// External oracle verdict: exit code 0 means barcode/frame-exact PASS.
    pub oracle_exit: Option<i32>,
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub oracle_summary: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FixtureReport {
    pub oracle: String,
    pub runs: Vec<FixtureRun>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CapabilityReport {
    pub schema: String,
    pub schema_version: u32,
    pub generated_at_unix_s: u64,
    pub tool_version: String,
    pub ffmpeg: Option<FfmpegBuild>,
    pub probe: ProbeSettings,
    pub listed_hwaccels: Vec<String>,
    /// Route encoders present in `ffmpeg -encoders`.
    pub listed_encoders: Vec<String>,
    pub encode: Vec<EncodeResult>,
    pub decode: Vec<DecodeResult>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fixtures: Option<FixtureReport>,
    pub notes: Vec<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn route_state_serializes_with_tag() {
        let s = serde_json::to_value(RouteState::ListedButFailed {
            kind: FailureKind::RuntimeMissing,
            reason: "DLL amfrt64.dll failed to open".into(),
        })
        .expect("json");
        assert_eq!(s["state"], "listed_but_failed");
        assert_eq!(s["kind"], "runtime_missing");
        let v = serde_json::to_value(RouteState::Validated).expect("json");
        assert_eq!(v, serde_json::json!({"state": "validated"}));
        let back: RouteState =
            serde_json::from_value(serde_json::json!({"state":"unverified","reason":"x"}))
                .expect("parse");
        assert_eq!(back, RouteState::Unverified { reason: "x".into() });
    }

    #[test]
    fn user_messages_are_plain() {
        let m = user_message(
            "HEVC 10-bit (NVIDIA)",
            &RouteState::ListedButFailed {
                kind: FailureKind::Unsupported,
                reason: "raw".into(),
            },
        );
        assert_eq!(
            m,
            "HEVC 10-bit (NVIDIA) is unavailable on this PC: the graphics hardware does not support this format or profile."
        );
        // Raw tool output stays in `reason`, never in the user message.
        let m = user_message(
            "H.264 (Media Foundation)",
            &RouteState::Unverified {
                reason: "C:\\secret".into(),
            },
        );
        assert!(!m.contains("secret"), "{m}");
        assert_eq!(
            user_message("H.264", &RouteState::Validated),
            "H.264 works on this PC."
        );
    }
}
