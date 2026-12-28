//! In-app AI Director.
//!
//! Sends the person's request to an OpenAI-compatible endpoint (OpenAI,
//! OpenRouter, a local server) together with the `aero-mcp` tools, and runs the
//! tool calls the model asks for. The tools are the same ones an external MCP
//! client gets, so protection, pins and revision checks apply unchanged and the
//! model never sees paths, shell access or raw FFmpeg arguments.

mod client;
mod director;
pub mod eleven;
pub mod helpers;
pub mod music;

pub use client::{AiConfig, OpenAiCompatible};
pub use director::{DirectorOutcome, Llm, run_director};
