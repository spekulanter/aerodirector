//! `aero-media`: media adapters around external FFmpeg tools.
//!
//! * [`runner`]: the [`runner::ProcessRunner`] abstraction. argv arrays only,
//!   no shell, timeout + kill, bounded stdout/stderr capture.
//! * [`probe`]: [`probe::CapabilityProbe`] lists encoders/hwaccels, then
//!   validates each route by a real tiny encode, ffprobe read-back and decode
//!   (ADR 0012, VIDEO_ENGINE.md "Scheduler and capability detection").
//! * [`fixtures`]: 1080p barcode-fixture checks per validated route.
//! * [`report`]: the schema-versioned [`report::CapabilityReport`].
#![forbid(unsafe_code)]

pub mod fixtures;
pub mod import;
pub mod jobs;
pub mod parse;
pub mod probe;
pub mod report;
pub mod runner;
pub mod sanitize;
pub mod session;
pub mod tools;
