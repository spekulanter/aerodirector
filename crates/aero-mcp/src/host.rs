//! What the tools need from the program they run in.

use aero_api::ProjectSession;
use aero_studio::Studio;
use rmcp::schemars;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Arc;

/// What a tool produced and whether it changed the project.
pub struct Outcome {
    pub value: Value,
    /// True when the project changed, so the host can save and refresh the UI.
    pub changed: bool,
}

pub type HostResult = Result<Outcome, String>;

/// Size of an exported film. The app chooses where the file goes.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize, schemars::JsonSchema)]
pub enum ExportSize {
    #[serde(rename = "720p")]
    P720,
    #[serde(rename = "1080p")]
    P1080,
    #[serde(rename = "4k")]
    K4,
}

/// Something the AI did, for the person watching.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Activity {
    pub tool: String,
    /// False when the tool starts, true when it is finished.
    pub done: bool,
    pub ok: bool,
    /// Small pictures that were given to the AI.
    pub pictures: u32,
    /// The one number that says most, such as how many shots were noted.
    pub count: Option<u32>,
    pub error: Option<String>,
}

/// Gives the tools exclusive access to the open project session.
pub trait Host: Send + Sync + 'static {
    /// Run `op` on the open project, or fail when none is open.
    fn run(&self, op: &mut dyn FnMut(&mut ProjectSession) -> HostResult) -> HostResult;

    /// Footage, music and film making for the open project.
    fn studio(&self) -> Result<Arc<Studio>, String>;

    /// Start exporting the film under a new name; the value holds its `job`.
    fn export(&self, _size: ExportSize) -> Result<Value, String> {
        Err("exporting is not available".into())
    }

    /// State, progress and result of a job started earlier.
    fn job_status(&self, _job: u32) -> Result<Value, String> {
        Err("there are no background jobs".into())
    }

    /// Ask a running job to stop.
    fn cancel_job(&self, _job: u32) -> Result<Value, String> {
        Err("there are no background jobs".into())
    }

    /// Show the person what the AI does.
    fn activity(&self, _activity: Activity) {}
}
