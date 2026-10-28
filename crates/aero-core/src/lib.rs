//! `aero-core`: the pure AeroDirector edit model.
//!
//! No IO, SQLite, Win32, GPU or FFmpeg (ADR 0036). Contents:
//! * [`time`]: integer flicks for sequence time, native rational source time,
//!   exact frame and sample conversions (ADR 0003).
//! * [`ids`]: stable typed IDs.
//! * [`model`]: Project, Track, Clip and the timeline invariants.
//! * [`command`] and [`op`]: typed Commands compiled to invertible Ops (ADR 0002).
//! * [`history`]: undo/redo and strict draft acceptance (ADR 0004, ADR 0032).
//! * [`snapshot`]: canonical serialization and the BLAKE3 snapshot hash.
#![forbid(unsafe_code)]

pub mod command;
pub mod history;
pub mod ids;
pub mod model;
pub mod op;
pub mod protection;
pub mod receipts;
pub mod snapshot;
pub mod source;
pub mod time;

#[cfg(test)]
mod color_label_test;

#[cfg(test)]
mod clip_lock_test;

#[cfg(test)]
mod clip_speed_test;
