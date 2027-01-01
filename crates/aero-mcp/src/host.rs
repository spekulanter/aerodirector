//! What the tools need from the program they run in.

use aero_api::ProjectSession;
use aero_studio::{SoundIdea, Studio};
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
    #[serde(rename = "1440p")]
    P1440,
    #[serde(rename = "4k")]
    K4,
}

/// Shape of the exported picture. Another shape than the film's is cut out
/// around the subject of every clip.
#[derive(
    Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize, schemars::JsonSchema,
)]
pub enum ExportShape {
    #[default]
    #[serde(rename = "16:9")]
    Wide,
    #[serde(rename = "9:16")]
    Upright,
    #[serde(rename = "1:1")]
    Square,
    #[serde(rename = "4:5")]
    Portrait,
    #[serde(rename = "21:9")]
    Cinema,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize, schemars::JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum ExportCodec {
    /// Plays everywhere.
    H264,
    /// Half the size, 10-bit colour.
    H265,
    /// Smallest, for new players.
    Av1,
    /// Huge, for other editors.
    ProRes,
}

#[derive(
    Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize, schemars::JsonSchema,
)]
#[serde(rename_all = "lowercase")]
pub enum ExportQuality {
    Small,
    #[default]
    Balanced,
    Best,
}

/// The file the AI wants. The app chooses where it goes.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, schemars::JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ExportOrder {
    pub size: ExportSize,
    #[serde(default)]
    pub shape: ExportShape,
    /// Default: h264, and h265 for 4k.
    pub codec: Option<ExportCodec>,
    #[serde(default)]
    pub quality: ExportQuality,
}

/// Music to be made by the service the person chose. These words and numbers
/// leave the computer, and what `follow_ms` says.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MusicOrder {
    pub brief: String,
    pub seconds: u32,
    /// Where the music should reach its high point, in milliseconds.
    pub peak_ms: Option<u32>,
    /// What happens when, in seconds: from, to, words.
    pub sections: Vec<(u32, u32, String)>,
    /// Where in the film the track begins, in milliseconds, when its maker may
    /// know what the film shows: in words, and in small pictures if it sees.
    pub follow_ms: Option<u32>,
    /// Id of the kind of music, when somebody chose one.
    pub genre: Option<String>,
    /// Kinds to choose from, ids and words, when nobody did.
    pub kinds: Vec<(String, String)>,
    /// Surprises to build in, when nobody said exactly what it should be.
    pub ideas: Vec<String>,
    /// A track of the library made earlier, to make another take of it.
    pub like: Option<String>,
    /// Name for the library, without an extension. Without one it is called
    /// after the film and the kind of music.
    pub name: String,
}

/// A change of the film the person may take or leave.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct EditIdea {
    pub title: String,
    pub why: String,
    /// Steps of `edit_film`, tried on the film as it was.
    pub steps: Value,
}

/// What an AI thinks would help. Nothing happens before the person says so.
#[derive(Clone, Debug, PartialEq)]
pub enum Ideas {
    Sounds(Vec<SoundIdea>),
    Edits(Vec<EditIdea>),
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
    fn export(&self, _order: ExportOrder) -> Result<Value, String> {
        Err("exporting is not available".into())
    }

    /// Save one frame of the film as a picture; its file name.
    fn picture(&self, _frame: u64) -> Result<String, String> {
        Err("saving pictures is not available".into())
    }

    /// Start making a new track for the library; the value holds its `job`.
    fn make_music(&self, _order: MusicOrder) -> Result<Value, String> {
        Err("making new music is not available; use compose_music or the library".into())
    }

    /// Start making these sounds and put them into the film when they are done;
    /// the value holds the `job`.
    fn make_sounds(&self, _wanted: Vec<SoundIdea>) -> Result<Value, String> {
        Err("making new sounds is not available; use the library".into())
    }

    /// Show the person ideas to choose from. They replace the earlier ones of
    /// the same kind.
    fn suggest(&self, _ideas: Ideas) -> Result<(), String> {
        Err("there is nobody to show suggestions to".into())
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
