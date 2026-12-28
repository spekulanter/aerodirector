//! The MCP tools: typed, frame-based edits over an `aero-api` session.

use std::sync::Arc;

use aero_api::{EditRequest, MediaDescriptor, ProjectSession};
use aero_core::{
    command::Edge,
    history::Rev,
    ids::{ClipId, MediaId},
    model::{CreativeLook, TransitionKind, V1},
    time::{FrameRate, SeqRange},
};
use rmcp::{
    ServerHandler,
    handler::server::{router::tool::ToolRouter, wrapper::Parameters},
    model::{ServerCapabilities, ServerConfig},
    schemars, tool, tool_handler, tool_router,
};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::frames::{frame_seq, seq_frame, source_frame, source_time};

/// What a tool produced and whether it changed the project.
pub struct Outcome {
    pub value: Value,
    /// True when the project changed, so the host can save and refresh the UI.
    pub changed: bool,
}

pub type HostResult = Result<Outcome, String>;

/// A background job the AI may start. Nothing here carries a path or a
/// command line: the app chooses where an export goes and how it runs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum JobRequest {
    OneTap {
        expected_revision: u64,
        style: JobStyle,
        target_seconds: u32,
    },
    RegenerateTail {
        expected_revision: u64,
        style: JobStyle,
        target_seconds: u32,
    },
    RegenerateUnprotected {
        expected_revision: u64,
        style: JobStyle,
        target_seconds: u32,
    },
    Export {
        preset: ExportKind,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum JobStyle {
    Cinematic,
    Highlight,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ExportKind {
    Source,
    P720,
    P1080,
    K4,
    P1080Vertical,
    K4Vertical,
}

/// Gives the tools exclusive access to the open project session.
pub trait Host: Send + Sync + 'static {
    /// Run `op` on the open project, or fail when none is open.
    fn run(&self, op: &mut dyn FnMut(&mut ProjectSession) -> HostResult) -> HostResult;

    /// Start a background job; the value holds its `job_id`.
    fn start_job(&self, _request: JobRequest) -> Result<Value, String> {
        Err("background jobs are not available".into())
    }

    /// Progress and result of a job started earlier.
    fn job_status(&self, _job_id: u32) -> Result<Value, String> {
        Err("background jobs are not available".into())
    }

    /// File names in the app's music library folder (the only place the AI may
    /// pick a soundtrack from).
    fn music_files(&self) -> Result<Vec<String>, String> {
        Err("the music library is not available".into())
    }

    /// Full path of a library file by name. The name must be a plain file name
    /// that exists in the library; the AI never supplies a path.
    fn music_path(&self, _name: &str) -> Result<String, String> {
        Err("the music library is not available".into())
    }

    /// Store a rendered soundtrack in the music library under `file_name` (a plain
    /// name, never overwriting an existing file) and return the stored name.
    fn store_music(&self, _file_name: &str, _bytes: Vec<u8>) -> Result<String, String> {
        Err("the music library is not available".into())
    }

    /// Ask a running job to stop.
    fn cancel_job(&self, _job_id: u32) -> Result<Value, String> {
        Err("background jobs are not available".into())
    }
}

#[derive(Clone)]
pub struct AeroMcp {
    host: Arc<dyn Host>,
    tool_router: ToolRouter<Self>,
}

impl AeroMcp {
    pub fn new(host: Arc<dyn Host>) -> Self {
        Self {
            host,
            tool_router: Self::tool_router(),
        }
    }
}

impl AeroMcp {
    /// The tools in the OpenAI function-calling shape, for the in-app director.
    pub fn tool_definitions(&self) -> Vec<Value> {
        self.tool_router
            .list_all()
            .into_iter()
            .map(|t| {
                json!({
                    "type": "function",
                    "function": {
                        "name": t.name,
                        "description": t.description,
                        "parameters": Value::Object((*t.input_schema).clone()),
                    }
                })
            })
            .collect()
    }

    /// Run a tool by name with JSON arguments: the same code path an external
    /// MCP client reaches, so every rule (protection, revision checks) applies.
    pub fn call_tool(&self, name: &str, args: Value) -> Result<String, String> {
        macro_rules! run {
            ($params:ty, $tool:ident) => {
                self.$tool(Parameters(
                    serde_json::from_value::<$params>(args)
                        .map_err(|e| format!("invalid arguments: {e}"))?,
                ))
            };
        }
        match name {
            "get_project" => self.get_project(),
            "append_clip" => run!(AppendParams, append_clip),
            "split_clip" => run!(SplitParams, split_clip),
            "trim_clip" => run!(TrimParams, trim_clip),
            "move_clip" => run!(MoveParams, move_clip),
            "reorder_clip" => run!(ReorderParams, reorder_clip),
            "delete_clip" => run!(ClipParams, delete_clip),
            "replace_source" => run!(ReplaceParams, replace_source),
            "set_transition" => run!(TransitionParams, set_transition),
            "set_speed" => run!(SpeedParams, set_speed),
            "set_look" => run!(LookParams, set_look),
            "set_clip_look" => run!(ClipLookParams, set_clip_look),
            "get_music_brief" => self.get_music_brief(),
            "list_music" => self.list_music(),
            "compose_music" => run!(ComposeParams, compose_music),
            "set_soundtrack" => run!(SoundtrackParams, set_soundtrack),
            "clear_soundtrack" => run!(RevisionParams, clear_soundtrack),
            "protect_clip" => run!(ClipParams, protect_clip),
            "pin_range" => run!(PinParams, pin_range),
            "run_one_tap" => run!(JobParams, run_one_tap),
            "regenerate_tail" => run!(JobParams, regenerate_tail),
            "regenerate_open_parts" => run!(JobParams, regenerate_open_parts),
            "export_video" => run!(ExportParams, export_video),
            "job_status" => run!(JobIdParams, job_status),
            "cancel_job" => run!(JobIdParams, cancel_job),
            "undo" => run!(RevisionParams, undo),
            "redo" => run!(RevisionParams, redo),
            other => Err(format!("unknown tool {other:?}")),
        }
    }
}

fn id<T: serde::de::DeserializeOwned>(text: &str, what: &str) -> Result<T, String> {
    serde_json::from_value(Value::String(text.to_owned()))
        .map_err(|_| format!("{what} {text:?} is not a valid id"))
}

fn rate_text(rate: FrameRate) -> String {
    let (num, den) = rate.fps();
    format!("{num}/{den}")
}

fn media_of(media: &[MediaDescriptor], media_id: MediaId) -> Result<&MediaDescriptor, String> {
    media
        .iter()
        .find(|m| m.id == media_id)
        .ok_or_else(|| format!("unknown media {media_id}"))
}

fn file_name(path: &std::path::Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn next_clip_id(session: &ProjectSession, extra: u64) -> Result<ClipId, String> {
    let max = session
        .timeline_view()
        .map_err(|e| e.to_string())?
        .clips
        .iter()
        .map(|c| c.clip_id.0)
        .max()
        .unwrap_or(0);
    max.checked_add(1 + extra)
        .map(ClipId)
        .ok_or_else(|| "clip ids exhausted".to_string())
}

fn project_json(session: &ProjectSession) -> Result<Value, String> {
    let (rate, _) = session.sequence_settings();
    let rs = session.revision_state();
    let view = session.timeline_view().map_err(|e| e.to_string())?;
    let media = session.media_list();
    let mut clips = Vec::new();
    let mut length = 0i64;
    for c in &view.clips {
        let start = seq_frame(rate, c.sequence_start);
        let dur = seq_frame(rate, c.duration);
        if let (Some(s), Some(d)) = (start, dur) {
            length = length.max(s + d);
        }
        let m = media.iter().find(|m| m.id == c.media_id);
        clips.push(json!({
            "clip_id": c.clip_id.to_string(),
            "media_id": c.media_id.to_string(),
            "start_frame": start,
            "duration_frames": dur,
            "source_in_frame": m.and_then(|m| source_frame(m, c.source_in)).map(|f| f.to_string()),
            "source_out_frame": m.and_then(|m| source_frame(m, c.source_out)).map(|f| f.to_string()),
            "protected": c.protected,
            "muted": c.muted,
            "transition_in_frames": c.transition_in_frames,
            "speed_percent": c.speed_pct,
        }));
    }
    let pins: Vec<Value> = view
        .pinned_ranges
        .iter()
        .map(|p| {
            json!({
                "start_frame": seq_frame(rate, p.seq.start),
                "end_frame": seq_frame(rate, p.seq.end),
            })
        })
        .collect();
    Ok(json!({
        "revision": rs.revision.0,
        "can_undo": rs.can_undo,
        "can_redo": rs.can_redo,
        "undo_depth": session.undo_depth(),
        "frame_rate": rate_text(rate),
        "length_frames": length,
        "look": serde_json::to_value(session.look()).map_err(|e| e.to_string())?,
        "music": session.background_music().map(|m| file_name(&m.file_path)),
        "media": media.iter().map(|m| json!({
            "media_id": m.id.to_string(),
            "file_name": file_name(&m.original_path),
            "frame_rate": format!("{}/{}", m.frame_rate.num, m.frame_rate.den),
            "frame_count": m.frame_count,
            "width": m.resolution.width,
            "height": m.resolution.height,
            "has_audio": m.has_audio,
        })).collect::<Vec<_>>(),
        "clips": clips,
        "pinned_ranges": pins,
    }))
}

/// What a music generator needs to know about the programme: length, pace and
/// mood, derived from the timeline (no analysis of the audio itself).
fn music_brief(session: &ProjectSession) -> Result<Value, String> {
    let (rate, _) = session.sequence_settings();
    let view = session.timeline_view().map_err(|e| e.to_string())?;
    let mut length = 0i64;
    for c in &view.clips {
        if let (Some(s), Some(d)) = (
            seq_frame(rate, c.sequence_start),
            seq_frame(rate, c.duration),
        ) {
            length = length.max(s + d);
        }
    }
    let (num, den) = rate.fps();
    let seconds = length * den / num.max(1);
    let clips = view.clips.len() as i64;
    let avg_tenths = if clips > 0 { seconds * 10 / clips } else { 0 };
    let cuts_per_minute = if seconds > 0 { clips * 60 / seconds } else { 0 };
    let (bpm_min, bpm_max, pace) = match cuts_per_minute {
        0..=5 => (70, 90, "slow and calm"),
        6..=14 => (90, 110, "steady"),
        _ => (110, 130, "fast and energetic"),
    };
    let look = serde_json::to_value(session.look()).map_err(|e| e.to_string())?;
    let mood = match look.as_str().unwrap_or("none") {
        "warm_cinematic" | "golden_hour" => "warm, uplifting, cinematic",
        "cool_teal" => "cool, atmospheric, modern",
        "moody" | "black_white" => "dark, dramatic, emotional",
        "vivid" | "natural_pop" => "bright, positive, adventurous",
        "faded" => "nostalgic, soft",
        _ => "neutral, cinematic",
    };
    Ok(json!({
        "duration_seconds": seconds,
        "clips": clips,
        "average_clip_seconds": format!("{}.{}", avg_tenths / 10, avg_tenths % 10),
        "cuts_per_minute": cuts_per_minute,
        "pace": pace,
        "suggested_bpm": [bpm_min, bpm_max],
        "mood": mood,
        "look": look,
        "has_soundtrack": session.background_music().is_some(),
        "note": "The soundtrack fades out over the last two seconds and is cut to the programme length, so generate a bit more than duration_seconds. Instrumental, no vocals, suits aerial drone footage.",
    }))
}

/// A text description for a music generator, with the programme length in
/// seconds. No file names, paths or footage details leave the computer.
pub fn music_prompt(session: &ProjectSession) -> Result<(String, u64), String> {
    let brief = music_brief(session)?;
    let seconds = brief["duration_seconds"].as_u64().unwrap_or(0);
    let bpm = brief["suggested_bpm"][0].as_u64().unwrap_or(90) + 10;
    let prompt = format!(
        "Instrumental background music for aerial drone footage, {} mood, {} pace, around {} BPM, no vocals, cinematic, clean mix, gentle ending.",
        brief["mood"].as_str().unwrap_or("cinematic"),
        brief["pace"].as_str().unwrap_or("steady"),
        bpm,
    );
    Ok((prompt, seconds))
}

fn done(session: &ProjectSession, extra: Value) -> Result<Outcome, String> {
    let rs = session.revision_state();
    let mut value = json!({
        "revision": rs.revision.0,
        "can_undo": rs.can_undo,
        "can_redo": rs.can_redo,
    });
    if let (Some(map), Value::Object(more)) = (value.as_object_mut(), extra) {
        map.extend(more);
    }
    Ok(Outcome {
        value,
        changed: true,
    })
}

fn text(result: HostResult) -> Result<String, String> {
    result.map(|o| o.value.to_string())
}

#[derive(Deserialize, schemars::JsonSchema)]
struct AppendParams {
    /// Revision from `get_project`; the edit is refused if the project moved on.
    expected_revision: u64,
    media_id: String,
    /// First source frame to use (inclusive).
    source_in_frame: i64,
    /// Source frame to stop at (exclusive).
    source_out_frame: i64,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct JobParams {
    expected_revision: u64,
    style: JobStyle,
    /// Wanted programme length in seconds.
    target_seconds: u32,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ExportParams {
    preset: ExportKind,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct JobIdParams {
    job_id: u32,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct SplitParams {
    expected_revision: u64,
    clip_id: String,
    /// Sequence frame strictly inside the clip.
    at_frame: i64,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct TrimParams {
    expected_revision: u64,
    clip_id: String,
    /// "in" or "out".
    edge: String,
    /// Frames to move the edge: positive = later, negative = earlier.
    frames: i64,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct MoveParams {
    expected_revision: u64,
    clip_id: String,
    to_frame: i64,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ClipParams {
    expected_revision: u64,
    clip_id: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ReorderParams {
    expected_revision: u64,
    clip_id: String,
    /// Zero-based position among the clips of the main track.
    to_index: u32,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ReplaceParams {
    expected_revision: u64,
    clip_id: String,
    media_id: String,
    /// First source frame to show; the clip keeps its length.
    source_in_frame: i64,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ComposeParams {
    /// Short name for the track, letters, digits, dash and space, e.g. "calm flight".
    name: String,
    /// Tempo, 40 to 200 beats per minute (a beat is a quarter note).
    bpm: u32,
    /// Up to 6 tracks, each one instrument.
    tracks: Vec<ComposeTrack>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ComposeTrack {
    /// pad (soft sustained chords), pluck (short plucked notes), bass, bell or lead.
    instrument: String,
    /// Level 0 to 100, default 70.
    level: Option<u8>,
    notes: Vec<ComposeNote>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ComposeNote {
    /// MIDI pitch 24 (C1) to 96 (C7); 60 is middle C.
    pitch: u8,
    /// Start in eighth notes from the beginning (2 eighths = 1 beat).
    start: u32,
    /// Length in eighth notes, at least 1.
    length: u32,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct SoundtrackParams {
    expected_revision: u64,
    /// File name from `list_music`, for example "calm-flight.mp3".
    name: String,
    /// Soundtrack level in dB, -60 to 12; 0 leaves it as recorded.
    volume_db: Option<f64>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct SpeedParams {
    expected_revision: u64,
    clip_id: String,
    /// 50 (half speed) to 200 (double speed); 100 is normal.
    speed_percent: u16,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct TransitionParams {
    expected_revision: u64,
    clip_id: String,
    /// Length in frames of the transition into this clip; 0 is a hard cut.
    frames: u64,
    /// fade, wipeleft, wiperight, wipeup, wipedown, slideleft, slideright, slideup, slidedown, fadeblack, fadewhite, dissolve, circleopen, circleclose, radial, zoomin, pixelize, smoothleft or smoothright.
    kind: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct LookParams {
    expected_revision: u64,
    /// none, warm_cinematic, natural_pop, vivid, cool_teal, golden_hour, moody, faded or black_white.
    look: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ClipLookParams {
    expected_revision: u64,
    clip_id: String,
    /// none, warm_cinematic, natural_pop, vivid, cool_teal, golden_hour, moody, faded or black_white.
    look: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct PinParams {
    expected_revision: u64,
    start_frame: i64,
    end_frame: i64,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct RevisionParams {
    expected_revision: u64,
}

impl AeroMcp {
    /// Run a batch of automatic edits built from the current session.
    fn edit<F>(&self, expected: u64, build: F) -> Result<String, String>
    where
        F: FnOnce(&ProjectSession) -> Result<(Vec<EditRequest>, Value), String> + Send,
    {
        let mut build = Some(build);
        text(self.host.run(&mut |session| {
            let build = build.take().ok_or("edit already ran")?;
            let (requests, extra) = build(session)?;
            session
                .apply_automatic_batch(Rev(expected), requests)
                .map_err(|e| e.to_string())?;
            done(session, extra)
        }))
    }
}

#[tool_router]
impl AeroMcp {
    #[tool(
        description = "Read the open project: revision, frame rate, media, timeline clips (in frames), pinned ranges, look and music. Call this first and pass its `revision` to every edit."
    )]
    fn get_project(&self) -> Result<String, String> {
        text(self.host.run(&mut |session| {
            Ok(Outcome {
                value: project_json(session)?,
                changed: false,
            })
        }))
    }

    #[tool(
        description = "Add a clip at the end of the timeline from a part of a media file (frames of that media). The new clip is unprotected."
    )]
    fn append_clip(&self, Parameters(p): Parameters<AppendParams>) -> Result<String, String> {
        self.edit(p.expected_revision, |session| {
            let media_id: MediaId = id(&p.media_id, "media_id")?;
            let media = media_of(session.media_list(), media_id)?;
            let clip_id = next_clip_id(session, 0)?;
            let request = EditRequest::Append {
                clip_id,
                media_id,
                source_in: source_time(media, p.source_in_frame)?,
                source_out: source_time(media, p.source_out_frame)?,
            };
            Ok((vec![request], json!({ "clip_id": clip_id.to_string() })))
        })
    }

    #[tool(
        description = "Split an unprotected clip at a sequence frame strictly inside it. The right part gets a new clip id."
    )]
    fn split_clip(&self, Parameters(p): Parameters<SplitParams>) -> Result<String, String> {
        self.edit(p.expected_revision, |session| {
            let (rate, _) = session.sequence_settings();
            let right = next_clip_id(session, 0)?;
            let request = EditRequest::Split {
                clip_id: id(&p.clip_id, "clip_id")?,
                at: frame_seq(rate, p.at_frame)?,
                right_clip_id: right,
            };
            Ok((vec![request], json!({ "right_clip_id": right.to_string() })))
        })
    }

    #[tool(
        description = "Move the in or out edge of an unprotected clip by a number of frames (positive = later)."
    )]
    fn trim_clip(&self, Parameters(p): Parameters<TrimParams>) -> Result<String, String> {
        self.edit(p.expected_revision, |session| {
            let (rate, _) = session.sequence_settings();
            let edge = match p.edge.as_str() {
                "in" => Edge::In,
                "out" => Edge::Out,
                other => return Err(format!("edge must be \"in\" or \"out\", not {other:?}")),
            };
            let request = EditRequest::Trim {
                clip_id: id(&p.clip_id, "clip_id")?,
                edge,
                delta: frame_seq(rate, p.frames)?,
            };
            Ok((vec![request], json!({})))
        })
    }

    #[tool(description = "Move an unprotected clip so it starts at a sequence frame.")]
    fn move_clip(&self, Parameters(p): Parameters<MoveParams>) -> Result<String, String> {
        self.edit(p.expected_revision, |session| {
            let (rate, _) = session.sequence_settings();
            let request = EditRequest::Move {
                clip_id: id(&p.clip_id, "clip_id")?,
                track_id: V1,
                at: frame_seq(rate, p.to_frame)?,
            };
            Ok((vec![request], json!({})))
        })
    }

    #[tool(description = "Move an unprotected clip to another position in the clip order.")]
    fn reorder_clip(&self, Parameters(p): Parameters<ReorderParams>) -> Result<String, String> {
        self.edit(p.expected_revision, |_| {
            let request = EditRequest::Reorder {
                clip_id: id(&p.clip_id, "clip_id")?,
                to_index: p.to_index as usize,
            };
            Ok((vec![request], json!({})))
        })
    }

    #[tool(description = "Delete an unprotected clip; later clips close the gap.")]
    fn delete_clip(&self, Parameters(p): Parameters<ClipParams>) -> Result<String, String> {
        self.edit(p.expected_revision, |_| {
            let request = EditRequest::Delete {
                clip_id: id(&p.clip_id, "clip_id")?,
            };
            Ok((vec![request], json!({})))
        })
    }

    #[tool(
        description = "Make an unprotected clip show a different part of a media file (or another media), keeping its place and length."
    )]
    fn replace_source(&self, Parameters(p): Parameters<ReplaceParams>) -> Result<String, String> {
        self.edit(p.expected_revision, |session| {
            let media_id: MediaId = id(&p.media_id, "media_id")?;
            let media = media_of(session.media_list(), media_id)?;
            let request = EditRequest::ReplaceSource {
                clip_id: id(&p.clip_id, "clip_id")?,
                media_id,
                source_in: source_time(media, p.source_in_frame)?,
            };
            Ok((vec![request], json!({})))
        })
    }

    #[tool(description = "Set the transition into an unprotected clip (0 frames = hard cut).")]
    fn set_transition(
        &self,
        Parameters(p): Parameters<TransitionParams>,
    ) -> Result<String, String> {
        self.edit(p.expected_revision, |_| {
            let kind = match p.kind.as_deref() {
                None => TransitionKind::Fade,
                Some(k) => id::<TransitionKind>(k, "kind")
                    .map_err(|_| format!("unknown transition kind {k:?}"))?,
            };
            let request = EditRequest::SetTransition {
                clip_id: id(&p.clip_id, "clip_id")?,
                frames: p.frames,
                kind,
            };
            Ok((vec![request], json!({})))
        })
    }

    #[tool(
        description = "Play an unprotected clip at a constant speed of 50 to 200 percent. The clip keeps its place and length on the timeline, so it shows more (faster) or less (slower) of the source and must still fit inside the media."
    )]
    fn set_speed(&self, Parameters(p): Parameters<SpeedParams>) -> Result<String, String> {
        self.edit(p.expected_revision, |_| {
            let request = EditRequest::SetSpeed {
                clip_id: id(&p.clip_id, "clip_id")?,
                speed_pct: p.speed_percent,
            };
            Ok((vec![request], json!({})))
        })
    }

    #[tool(
        description = "Describe the programme for music: length, pace (cuts per minute), a suggested tempo range and a mood from the look. Use it to choose or generate a fitting track."
    )]
    fn get_music_brief(&self) -> Result<String, String> {
        text(self.host.run(&mut |session| {
            Ok(Outcome {
                value: music_brief(session)?,
                changed: false,
            })
        }))
    }

    #[tool(
        description = "Write a short piece of instrumental music as a note score and save it in the music library (then use `set_soundtrack` with the returned name). Max 4000 notes, 6 tracks, 300 seconds. Sound is a simple built-in synthesiser: good for calm pads, plucks and bells under drone footage. Match bpm and length to `get_music_brief`."
    )]
    fn compose_music(&self, Parameters(p): Parameters<ComposeParams>) -> Result<String, String> {
        use aero_music::{Instrument, Note, Score, Track};
        let mut tracks = Vec::new();
        for t in p.tracks {
            let instrument: Instrument =
                serde_json::from_value(Value::String(t.instrument.clone())).map_err(|_| {
                    format!(
                        "unknown instrument {:?}; use pad, pluck, bass, bell or lead",
                        t.instrument
                    )
                })?;
            tracks.push(Track {
                instrument,
                level: t.level.unwrap_or(70),
                notes: t
                    .notes
                    .iter()
                    .map(|n| Note {
                        pitch: n.pitch,
                        start: n.start,
                        length: n.length,
                    })
                    .collect(),
            });
        }
        let score = Score { bpm: p.bpm, tracks };
        let seconds = score.seconds();
        let wav = aero_music::render_wav(&score).map_err(|e| e.to_string())?;
        let base: String = p
            .name
            .trim()
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '-' {
                    c
                } else {
                    '-'
                }
            })
            .collect::<String>()
            .trim_matches('-')
            .to_lowercase();
        if base.is_empty() {
            return Err("give the track a name".into());
        }
        let stored = self.host.store_music(&format!("{base}.wav"), wav)?;
        Ok(json!({ "file": stored, "seconds": seconds }).to_string())
    }

    #[tool(
        description = "List the music files in the app's music library folder. These are the only files the AI can use as a soundtrack."
    )]
    fn list_music(&self) -> Result<String, String> {
        self.host
            .music_files()
            .map(|names| json!({ "files": names }).to_string())
    }

    #[tool(
        description = "Use a track from the music library as the soundtrack (replaces the current one). It is cut to the programme length and fades out at the end."
    )]
    fn set_soundtrack(
        &self,
        Parameters(p): Parameters<SoundtrackParams>,
    ) -> Result<String, String> {
        let path = self.host.music_path(&p.name)?;
        self.edit(p.expected_revision, |_| {
            Ok((
                vec![EditRequest::SetBackgroundMusic {
                    file_path: Some(path),
                    volume_db: p.volume_db.unwrap_or(0.0),
                    start: aero_core::time::SeqTime::ZERO,
                }],
                json!({}),
            ))
        })
    }

    #[tool(description = "Remove the soundtrack.")]
    fn clear_soundtrack(
        &self,
        Parameters(p): Parameters<RevisionParams>,
    ) -> Result<String, String> {
        self.edit(p.expected_revision, |_| {
            Ok((
                vec![EditRequest::SetBackgroundMusic {
                    file_path: None,
                    volume_db: 0.0,
                    start: aero_core::time::SeqTime::ZERO,
                }],
                json!({}),
            ))
        })
    }

    #[tool(
        description = "Set the project-wide creative look: none, warm_cinematic, natural_pop, vivid, cool_teal, golden_hour, moody, faded or black_white."
    )]
    fn set_look(&self, Parameters(p): Parameters<LookParams>) -> Result<String, String> {
        self.edit(p.expected_revision, |_| {
            let look: CreativeLook = id(&p.look, "look")?;
            Ok((vec![EditRequest::SetLook { look }], json!({})))
        })
    }

    #[tool(
        description = "Set the creative look of one unprotected clip, on top of the project look: none, warm_cinematic, natural_pop, vivid, cool_teal, golden_hour, moody, faded or black_white. Use none to remove it."
    )]
    fn set_clip_look(&self, Parameters(p): Parameters<ClipLookParams>) -> Result<String, String> {
        self.edit(p.expected_revision, |_| {
            let look: CreativeLook = id(&p.look, "look")?;
            let request = EditRequest::SetClipLook {
                clip_id: id(&p.clip_id, "clip_id")?,
                look,
            };
            Ok((vec![request], json!({})))
        })
    }

    #[tool(
        description = "Protect a clip so no automatic edit changes it. Protection can be added here but only the person can remove it."
    )]
    fn protect_clip(&self, Parameters(p): Parameters<ClipParams>) -> Result<String, String> {
        text(self.host.run(&mut |session| {
            session
                .apply(
                    Rev(p.expected_revision),
                    EditRequest::SetProtected {
                        clip_id: id(&p.clip_id, "clip_id")?,
                        protected: true,
                    },
                )
                .map_err(|e| e.to_string())?;
            done(session, json!({}))
        }))
    }

    #[tool(
        description = "Pin a timeline range [start_frame, end_frame) so automatic edits keep it. Pins can be added here but only the person can remove them."
    )]
    fn pin_range(&self, Parameters(p): Parameters<PinParams>) -> Result<String, String> {
        text(self.host.run(&mut |session| {
            let (rate, _) = session.sequence_settings();
            let range = SeqRange::new(
                frame_seq(rate, p.start_frame)?,
                frame_seq(rate, p.end_frame)?,
            );
            session
                .apply(
                    Rev(p.expected_revision),
                    EditRequest::SetPinnedRange {
                        track_id: V1,
                        range,
                        pinned: true,
                    },
                )
                .map_err(|e| e.to_string())?;
            done(session, json!({}))
        }))
    }

    #[tool(
        description = "Build the first timeline from the imported footage (only on an empty timeline). Runs in the background: returns a job_id, poll `job_status`."
    )]
    fn run_one_tap(&self, Parameters(p): Parameters<JobParams>) -> Result<String, String> {
        self.host
            .start_job(JobRequest::OneTap {
                expected_revision: p.expected_revision,
                style: p.style,
                target_seconds: p.target_seconds,
            })
            .map(|v| v.to_string())
    }

    #[tool(
        description = "Re-plan only the unprotected end of the timeline; clips the person made or protected stay. Background job: poll `job_status`."
    )]
    fn regenerate_tail(&self, Parameters(p): Parameters<JobParams>) -> Result<String, String> {
        self.host
            .start_job(JobRequest::RegenerateTail {
                expected_revision: p.expected_revision,
                style: p.style,
                target_seconds: p.target_seconds,
            })
            .map(|v| v.to_string())
    }

    #[tool(
        description = "Re-plan every unprotected part between protected clips and pinned ranges, plus the tail. Background job: poll `job_status`."
    )]
    fn regenerate_open_parts(
        &self,
        Parameters(p): Parameters<JobParams>,
    ) -> Result<String, String> {
        self.host
            .start_job(JobRequest::RegenerateUnprotected {
                expected_revision: p.expected_revision,
                style: p.style,
                target_seconds: p.target_seconds,
            })
            .map(|v| v.to_string())
    }

    #[tool(
        description = "Export the programme to the project's exports folder under a new name (never overwrites). Background job: poll `job_status`; the result gives the file name only."
    )]
    fn export_video(&self, Parameters(p): Parameters<ExportParams>) -> Result<String, String> {
        self.host
            .start_job(JobRequest::Export { preset: p.preset })
            .map(|v| v.to_string())
    }

    #[tool(
        description = "State of a background job: queued/running/done/failed, progress and result."
    )]
    fn job_status(&self, Parameters(p): Parameters<JobIdParams>) -> Result<String, String> {
        self.host.job_status(p.job_id).map(|v| v.to_string())
    }

    #[tool(description = "Cancel a running background job.")]
    fn cancel_job(&self, Parameters(p): Parameters<JobIdParams>) -> Result<String, String> {
        self.host.cancel_job(p.job_id).map(|v| v.to_string())
    }

    #[tool(description = "Undo the last edit (also undoes the person's own last edit).")]
    fn undo(&self, Parameters(p): Parameters<RevisionParams>) -> Result<String, String> {
        text(self.host.run(&mut |session| {
            session
                .undo(Rev(p.expected_revision))
                .map_err(|e| e.to_string())?;
            done(session, json!({}))
        }))
    }

    #[tool(description = "Redo the last undone edit.")]
    fn redo(&self, Parameters(p): Parameters<RevisionParams>) -> Result<String, String> {
        text(self.host.run(&mut |session| {
            session
                .redo(Rev(p.expected_revision))
                .map_err(|e| e.to_string())?;
            done(session, json!({}))
        }))
    }
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for AeroMcp {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
    }
}
