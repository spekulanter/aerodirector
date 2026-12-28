//! Local MCP server for AeroDirector.
//!
//! An AI client (Claude Code, Codex, ...) sees the footage and the finished
//! film as pictures and gets a small set of strong tools over the same
//! `aero-api` session the editor uses. It speaks seconds, shots and clips,
//! never raw FFmpeg arguments, shell commands or filesystem paths. Edits run
//! as *automatic* edits, so clips the person made or protected stay untouched;
//! protection can only be added, never removed, through this server.

mod bridge;
mod clock;
mod edit;
mod frames;
mod graphics;
mod guides;
mod host;
mod http;
mod music;
mod server;
mod view;

pub use bridge::{AppAddress, FindApp, bridge_between, serve_bridge, serve_stdio};
pub use host::{
    Activity, EditIdea, ExportCodec, ExportOrder, ExportQuality, ExportShape, ExportSize, Host,
    HostResult, Ideas, MusicOrder, Outcome,
};
pub use http::{ServeConfig, serve_http};
pub use music::music_prompt;
pub use server::{AeroMcp, Reply};
