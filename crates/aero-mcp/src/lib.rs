//! Local MCP server for AeroDirector.
//!
//! External AI clients (Claude Code, Codex, OpenCode, ...) get a small set of
//! typed tools over the same `aero-api` session the editor uses. The tools speak
//! frames, never raw FFmpeg/MLT arguments, shell commands or filesystem paths.
//! Edits run as *automatic* edits, so clips the person made or protected stay
//! untouched; protection can only be added, never removed, through this server.

mod frames;
mod http;
mod server;

pub use http::{ServeConfig, serve_http};
pub use server::{
    AeroMcp, ExportKind, Host, HostResult, JobRequest, JobStyle, Outcome, music_prompt,
};
