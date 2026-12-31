//! The only mutable project API: revision checked edits, registry and project files.
use aero_core::{
    command::{Command, Edge},
    graphic::Graphic,
    history::{BatchError, Branch, HistoryError, MAX_BATCH_COMMANDS, Rev},
    ids::{ClipId, DraftId, MediaId, ProjectId, TrackId},
    model::{
        ClipContent, MediaInfo, MediaRegistry, PinnedRange, Project, SourceRule, SourceRuleKind,
        T1, V1, validate,
    },
    protection::{ProtectionViolation, check_automatic_result},
    snapshot::{SnapshotHash, snapshot_hash},
    sound::{MusicShape, Sound},
    source::{ExactTime, SourceMap},
    style::{ClipEffect, ClipMotion, ColorAdjust, Finish, SpeedRamp, TitleDesign},
    time::{FLICKS_PER_SECOND, FrameRate, Rational32, SeqRange, SeqTime, SrcTime},
};
mod arrange;
mod edges;
mod notes;
pub use arrange::{ArrangedClip, ArrangedMusic, ArrangedPart, ArrangedTitle, Arrangement};
pub use edges::{Edges, edge_counts};
use notes::ShotNotes;
pub use notes::{NoteError, ShotNote, ShotRole};

use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(deny_unknown_fields)]
pub struct Resolution {
    pub width: u32,
    pub height: u32,
}

/// What a video is for the film.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum MediaRole {
    /// Filmed by the person; everything is made of it.
    #[default]
    Footage,
    /// A ready-made opening with its own sound. The music waits for its end.
    Intro,
    /// A ready-made closing with its own sound. The music ends before it.
    Outro,
}
impl MediaRole {
    fn is_footage(&self) -> bool {
        *self == Self::Footage
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(deny_unknown_fields)]
pub struct MediaDescriptor {
    pub id: MediaId,
    #[cfg_attr(feature = "specta", specta(type = String))]
    pub original_path: PathBuf,
    #[cfg_attr(feature = "specta", specta(type = Option<String>))]
    pub proxy_path: Option<PathBuf>,
    pub frame_rate: Rational32,
    pub time_base: Rational32,
    #[cfg_attr(feature = "specta", specta(type = f64))]
    pub frame_count: u64,
    pub duration: SrcTime,
    pub resolution: Resolution,
    pub has_audio: bool,
    #[cfg_attr(feature = "specta", specta(type = Option<serde_json::Value>))]
    pub dji_summary: Option<serde_json::Value>,
    /// The day the drone wrote into the file, `YYYY-MM-DD`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filmed_on: Option<String>,
    #[cfg_attr(feature = "specta", specta(type = Option<String>))]
    pub srt_path: Option<PathBuf>,
    #[serde(default, skip_serializing_if = "MediaRole::is_footage")]
    pub role: MediaRole,
}

impl MediaDescriptor {
    /// Frames that lie inside the video for their whole time. Some recorders
    /// write a length that ends a little before the last frame does, and a clip
    /// must never reach behind it.
    pub fn whole_frames(&self) -> u64 {
        let (base, rate) = (self.duration.time_base, self.frame_rate);
        let time = i128::from(self.duration.ticks) * i128::from(base.num) * i128::from(rate.num);
        let frame = i128::from(base.den) * i128::from(rate.den);
        u64::try_from(time.checked_div(frame).unwrap_or(0))
            .unwrap_or(0)
            .min(self.frame_count)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum EditRequest {
    Append {
        clip_id: ClipId,
        media_id: MediaId,
        source_in: ExactTime,
        source_out: ExactTime,
    },
    Insert {
        clip_id: ClipId,
        media_id: MediaId,
        at: SeqTime,
        source_in: ExactTime,
        source_out: ExactTime,
    },
    Split {
        clip_id: ClipId,
        at: SeqTime,
        right_clip_id: ClipId,
    },
    Trim {
        clip_id: ClipId,
        edge: Edge,
        delta: SeqTime,
    },
    Move {
        clip_id: ClipId,
        track_id: TrackId,
        at: SeqTime,
    },
    Reorder {
        clip_id: ClipId,
        #[cfg_attr(feature = "specta", specta(type = u32))]
        to_index: usize,
    },
    Delete {
        clip_id: ClipId,
    },
    RippleDelete {
        track_id: TrackId,
        range: SeqRange,
    },
    /// Human-only: protect or unprotect one clip.
    SetProtected {
        clip_id: ClipId,
        protected: bool,
    },
    /// Human-only: mute or unmute one clip's audio.
    SetMuted {
        clip_id: ClipId,
        muted: bool,
    },
    /// Human-only: pin (or unpin) an exact sequence range on a track.
    SetPinnedRange {
        track_id: TrackId,
        range: SeqRange,
        pinned: bool,
    },
    /// Human-only: add or remove a never-use/prefer exact source interval.
    SetSourceRule {
        kind: SourceRuleKind,
        media_id: MediaId,
        source_in: ExactTime,
        source_out: ExactTime,
        enabled: bool,
    },
    /// Show a different part of the media (or other media) in a clip, keeping
    /// its place, length, protection, audio settings and transition. The source
    /// starts at `source_in` and runs for the clip's current duration.
    ReplaceSource {
        clip_id: ClipId,
        media_id: MediaId,
        source_in: ExactTime,
    },
    /// Play a clip faster or slower at a constant speed (50 to 200 percent).
    /// The clip keeps its place, start point and length on the timeline, so the
    /// source it shows grows or shrinks; it must still fit inside the media.
    SetSpeed {
        clip_id: ClipId,
        speed_pct: u16,
    },
    /// Set per-clip audio gain in dB (-60.0 to +12.0). Only applies when media has audio.
    SetAudioGain {
        clip_id: ClipId,
        gain_db: f64,
    },
    /// Set per-clip audio fade-in duration (sequence time, grid-aligned to 48kHz).
    SetAudioFadeIn {
        clip_id: ClipId,
        duration: SeqTime,
    },
    /// Set per-clip audio fade-out duration (sequence time, grid-aligned to 48kHz).
    SetAudioFadeOut {
        clip_id: ClipId,
        duration: SeqTime,
    },
    /// Set per-clip transition duration and kind (0 = hard cut).
    SetTransition {
        clip_id: ClipId,
        #[cfg_attr(feature = "specta", specta(type = u32))]
        frames: u64,
        kind: aero_core::model::TransitionKind,
    },
    /// Set the creative look of one clip (`None` = only the project look).
    SetClipLook {
        clip_id: ClipId,
        look: aero_core::model::CreativeLook,
    },
    /// Set the speed change inside one clip around its own speed.
    SetSpeedRamp {
        clip_id: ClipId,
        ramp: SpeedRamp,
    },
    /// Set the slow digital camera move of one clip.
    SetMotion {
        clip_id: ClipId,
        motion: ClipMotion,
    },
    /// Give a clip an effect, for `range` of it (from its start) or all of it.
    SetEffect {
        clip_id: ClipId,
        effect: ClipEffect,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        range: Option<SeqRange>,
    },
    /// Set the colour adjustments of one clip.
    SetClipAdjust {
        clip_id: ClipId,
        adjust: ColorAdjust,
    },
    /// Put a title over the picture from `at` for `duration`.
    AddTitle {
        clip_id: ClipId,
        text: String,
        design: TitleDesign,
        at: SeqTime,
        duration: SeqTime,
    },
    /// Change what a title says and how it looks.
    SetTitle {
        clip_id: ClipId,
        text: String,
        design: TitleDesign,
    },
    /// Set the project-wide creative look (rendered into preview and export).
    SetLook {
        look: aero_core::model::CreativeLook,
    },
    /// Set the project-wide colour adjustments.
    SetAdjust {
        adjust: ColorAdjust,
    },
    /// Set look strength, grain, vignette, bars and the opening and closing
    /// fades of the whole film.
    SetFinish {
        finish: Finish,
    },
    /// Set or clear the project-level background music track.
    SetBackgroundMusic {
        file_path: Option<String>,
        volume_db: f64,
        /// Where in the track the film starts.
        #[serde(default)]
        start: SeqTime,
        /// Cuts, volume curve and fades.
        #[serde(default)]
        shape: MusicShape,
    },
    /// Make these the sounds of the film, whatever it had before.
    SetSounds {
        sounds: Vec<Sound>,
    },
    /// Make these the moving graphics of the film, whatever it had before.
    SetGraphics {
        graphics: Vec<Graphic>,
    },
}

impl EditRequest {
    /// Rule/protection changes are intentional human edits, never automatic.
    fn is_rule_change(&self) -> bool {
        matches!(
            self,
            Self::SetProtected { .. } | Self::SetPinnedRange { .. } | Self::SetSourceRule { .. }
        )
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct TimelineClip {
    pub clip_id: ClipId,
    pub media_id: MediaId,
    pub sequence_start: SeqTime,
    pub duration: SeqTime,
    pub source_in: ExactTime,
    pub source_out: ExactTime,
    /// Constant playback speed in percent (100 = normal).
    pub speed_pct: u16,
    pub protected: bool,
    pub muted: bool,
    pub audio_gain_db: f64,
    pub audio_fade_in: SeqTime,
    pub audio_fade_out: SeqTime,
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub transition_in_frames: u64,
    pub transition_kind: aero_core::model::TransitionKind,
    #[serde(default)]
    pub look: aero_core::model::CreativeLook,
    #[serde(default)]
    pub ramp: SpeedRamp,
    #[serde(default)]
    pub motion: ClipMotion,
    pub effect: ClipEffect,
    /// The part of the clip with the effect, from the start of the clip;
    /// `None` for all of it.
    #[serde(default)]
    pub effect_range: Option<SeqRange>,
    #[serde(default)]
    pub adjust: ColorAdjust,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct TimelineTitle {
    pub clip_id: ClipId,
    pub text: String,
    pub design: TitleDesign,
    pub sequence_start: SeqTime,
    pub duration: SeqTime,
    pub protected: bool,
}
/// What applies to the whole film.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct FilmStyle {
    pub look: aero_core::model::CreativeLook,
    pub adjust: ColorAdjust,
    pub finish: Finish,
    pub music: Option<FilmMusic>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct FilmMusic {
    /// File name in the music library.
    pub file: String,
    pub volume_db: f64,
    pub start: SeqTime,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct TimelineView {
    pub clips: Vec<TimelineClip>,
    #[serde(default)]
    pub titles: Vec<TimelineTitle>,
    #[serde(default)]
    pub style: FilmStyle,
    #[serde(default)]
    pub sounds: Vec<Sound>,
    #[serde(default)]
    pub graphics: Vec<Graphic>,
    pub pinned_ranges: Vec<PinnedRange>,
    pub source_rules: Vec<SourceRule>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct RevisionState {
    pub revision: Rev,
    pub can_undo: bool,
    pub can_redo: bool,
}

#[derive(Debug, thiserror::Error)]
pub enum SessionError {
    #[error("stale revision: expected {expected:?}, current revision is {actual:?}")]
    StaleRevision { expected: Rev, actual: Rev },
    #[error("unknown media {0}")]
    UnknownMedia(MediaId),
    #[error("invalid source range")]
    InvalidSourceRange,
    #[error("{0} is not a title")]
    NotATitle(ClipId),
    #[error("source duration cannot be represented in sequence flicks")]
    InexactDuration,
    /// A mixed-rate source window shorter than one frame-lattice step: it
    /// cannot be shortened onto the sequence grid without becoming empty.
    #[error(
        "source window of {requested_source_frames} source frames cannot be placed on a {sequence_rate} sequence: {media} at {source_rate} fps needs at least {minimum_source_frames} source frames ({minimum_sequence_frames} sequence frames)"
    )]
    SourceWindowTooShort {
        media: MediaId,
        source_rate: Rational32,
        sequence_rate: Rational32,
        /// Requested length in source frames, reduced (`599`, or `1/2`).
        requested_source_frames: String,
        minimum_source_frames: i128,
        minimum_sequence_frames: i128,
    },
    #[error("media metadata is invalid")]
    InvalidMedia,
    #[error(transparent)]
    Batch(#[from] aero_core::history::BatchError),
    #[error(transparent)]
    History(#[from] HistoryError),
    #[error(transparent)]
    Command(#[from] aero_core::command::CommandError),
    #[error(transparent)]
    Io(#[from] io::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
    #[error("automatic edit rejected: {0}")]
    Protection(#[from] ProtectionViolation),
    #[error("rule and protection changes are manual-only")]
    ManualOnly,
    #[error("unsupported project format version {0}")]
    UnknownFormatVersion(u32),
    #[error("project file has invalid core/media state: {0}")]
    InvalidProject(String),
    #[error(transparent)]
    Note(#[from] NoteError),
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ProjectFile {
    format_version: u32,
    core: Project,
    media: Vec<MediaDescriptor>,
    ui: serde_json::Value,
    resolution: Resolution,
    /// What is on the shots; added in version 3.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    notes: Vec<ShotNote>,
}
/// 1: before protection. 2: protection, pins and source rules. 3: shot notes,
/// titles with a design, ramps, digital moves, colour adjustments and finish.
const FORMAT_VERSION: u32 = 3;
static TEMP_ID: AtomicU64 = AtomicU64::new(0);

#[derive(Clone)]
pub struct ProjectSession {
    branch: Branch,
    registry: MediaRegistry,
    media: Vec<MediaDescriptor>,
    resolution: Resolution,
    ui: serde_json::Value,
    notes: ShotNotes,
}

impl ProjectSession {
    pub fn new(project_id: ProjectId, frame_rate: FrameRate, resolution: Resolution) -> Self {
        let registry = MediaRegistry::default();
        let project = Project::new_mvp(project_id, frame_rate);
        let branch = Branch::new(project, &registry).expect("empty project is valid");
        Self {
            branch,
            registry,
            media: Vec::new(),
            resolution,
            ui: serde_json::Value::Null,
            notes: ShotNotes::default(),
        }
    }
    pub fn register_media(&mut self, descriptor: MediaDescriptor) -> Result<(), SessionError> {
        let info = media_info(&descriptor)?;
        let mut candidate = self.registry.clone();
        candidate.insert(info);
        validate(self.branch.project(), &candidate)
            .map_err(|e| SessionError::InvalidProject(e.to_string()))?;
        self.registry = candidate;
        if let Some(existing) = self.media.iter_mut().find(|m| m.id == descriptor.id) {
            *existing = descriptor;
        } else {
            self.media.push(descriptor);
            self.media.sort_by_key(|m| m.id);
        }
        Ok(())
    }
    pub fn apply(
        &mut self,
        expected_revision: Rev,
        request: EditRequest,
    ) -> Result<Rev, SessionError> {
        self.apply_batch(expected_revision, vec![request])
    }
    /// Manual (human) edits. New clips are protected; manually modified
    /// generated clips become protected as part of the same atomic batch.
    pub fn apply_batch(
        &mut self,
        expected_revision: Rev,
        requests: Vec<EditRequest>,
    ) -> Result<Rev, SessionError> {
        self.apply_batch_internal(expected_revision, requests, false)
    }

    /// Automatic (planner/AI) edits. New clips are unprotected generated
    /// material, rule changes are refused, and the complete candidate is
    /// checked against the base state's protected clips, pinned ranges and
    /// never-use source rules before it can be accepted.
    pub fn apply_automatic_batch(
        &mut self,
        expected_revision: Rev,
        requests: Vec<EditRequest>,
    ) -> Result<Rev, SessionError> {
        self.apply_batch_internal(expected_revision, requests, true)
    }

    fn apply_batch_internal(
        &mut self,
        expected_revision: Rev,
        requests: Vec<EditRequest>,
        automatic: bool,
    ) -> Result<Rev, SessionError> {
        self.check_revision(expected_revision)?;
        match requests.len() {
            0 => return Err(SessionError::Batch(BatchError::Empty)),
            n if n > MAX_BATCH_COMMANDS => {
                return Err(SessionError::Batch(BatchError::TooMany {
                    count: n,
                    max: MAX_BATCH_COMMANDS,
                }));
            }
            _ => {}
        }
        if automatic && requests.iter().any(EditRequest::is_rule_change) {
            return Err(SessionError::ManualOnly);
        }
        let draft_id = DraftId(self.branch.id().0 ^ self.branch.head().0.wrapping_add(1));
        let mut draft = self.branch.create_draft(draft_id);
        for (index, request) in requests.into_iter().enumerate() {
            // Appends resolve against the state produced by the operations before
            // them in this batch, not against the state the batch started from.
            let append_at = draft.project().track(V1).expect("V1 exists").end();
            let touched = if automatic {
                Vec::new()
            } else {
                self.touched_clips(&request, draft.project())
            };
            let mut command = self.command(request, append_at, draft.project())?;
            if automatic && let Command::AddClip { protected, .. } = &mut command {
                *protected = false;
            }
            let at = |error| SessionError::Batch(BatchError::Command { index, error });
            draft.execute(command, &self.registry).map_err(at)?;
            // Provenance: a human edit to generated material protects the
            // resulting clips, recorded as explicit undoable commands.
            for clip in touched {
                if draft
                    .project()
                    .find_clip(clip)
                    .is_some_and(|(_, c)| !c.protected)
                {
                    let protect = Command::ToggleProtection {
                        clip,
                        protected: true,
                    };
                    draft.execute(protect, &self.registry).map_err(at)?;
                }
            }
        }
        if automatic {
            let closings: Vec<MediaId> = self
                .media
                .iter()
                .filter(|m| m.role == MediaRole::Outro)
                .map(|m| m.id)
                .collect();
            check_automatic_result(self.branch.project(), draft.project(), &closings)?;
        }
        self.branch
            .accept(&draft, &self.registry)
            .map_err(|e| SessionError::InvalidProject(e.to_string()))?;
        Ok(self.branch.head())
    }
    /// Clips directly modified by a manual request (not collateral shifts).
    fn touched_clips(&self, request: &EditRequest, project: &Project) -> Vec<ClipId> {
        match request {
            EditRequest::Split {
                clip_id,
                right_clip_id,
                ..
            } => vec![*clip_id, *right_clip_id],
            EditRequest::Trim { clip_id, .. }
            | EditRequest::ReplaceSource { clip_id, .. }
            | EditRequest::SetSpeed { clip_id, .. }
            | EditRequest::SetClipLook { clip_id, .. }
            | EditRequest::SetSpeedRamp { clip_id, .. }
            | EditRequest::SetMotion { clip_id, .. }
            | EditRequest::SetEffect { clip_id, .. }
            | EditRequest::SetClipAdjust { clip_id, .. }
            | EditRequest::SetTitle { clip_id, .. }
            | EditRequest::Move { clip_id, .. }
            | EditRequest::Reorder { clip_id, .. } => vec![*clip_id],
            EditRequest::RippleDelete { track_id, range } => project
                .track(*track_id)
                .map(|t| {
                    t.clips
                        .values()
                        .filter(|c| c.seq.overlaps(*range))
                        .map(|c| c.id)
                        .collect()
                })
                .unwrap_or_default(),
            _ => Vec::new(),
        }
    }
    fn check_revision(&self, expected: Rev) -> Result<(), SessionError> {
        if expected != self.branch.head() {
            Err(SessionError::StaleRevision {
                expected,
                actual: self.branch.head(),
            })
        } else {
            Ok(())
        }
    }
    /// `base` is the project the request resolves against: inside a batch, the draft
    /// produced by the requests before it.
    fn command(
        &self,
        r: EditRequest,
        append_at: SeqTime,
        base: &aero_core::model::Project,
    ) -> Result<Command, SessionError> {
        Ok(match r {
            EditRequest::Append {
                clip_id,
                media_id,
                source_in,
                source_out,
            } => self.add(clip_id, media_id, append_at, source_in, source_out)?,
            EditRequest::Insert {
                clip_id,
                media_id,
                at,
                source_in,
                source_out,
            } => self.add(clip_id, media_id, at, source_in, source_out)?,
            EditRequest::Split {
                clip_id,
                at,
                right_clip_id,
            } => Command::SplitClip {
                clip: clip_id,
                at,
                new_clip_id: right_clip_id,
            },
            EditRequest::Trim {
                clip_id,
                edge,
                delta,
            } => Command::TrimClip {
                clip: clip_id,
                edge,
                delta,
            },
            EditRequest::Move {
                clip_id,
                track_id,
                at,
            } => Command::MoveClip {
                clip: clip_id,
                track: track_id,
                start: at,
            },
            EditRequest::Reorder { clip_id, to_index } => Command::Reorder {
                clip: clip_id,
                to_index,
            },
            EditRequest::Delete { clip_id } => Command::RemoveClip { clip: clip_id },
            EditRequest::RippleDelete { track_id, range } => Command::RippleDelete {
                track: track_id,
                range,
            },
            EditRequest::SetProtected { clip_id, protected } => Command::ToggleProtection {
                clip: clip_id,
                protected,
            },
            EditRequest::SetMuted { clip_id, muted } => Command::ToggleMute {
                clip: clip_id,
                muted,
            },
            EditRequest::SetPinnedRange {
                track_id,
                range,
                pinned,
            } => Command::TogglePinnedRange {
                pinned: PinnedRange {
                    track: track_id,
                    seq: range,
                },
                add: pinned,
            },
            EditRequest::SetSourceRule {
                kind,
                media_id,
                source_in,
                source_out,
                enabled,
            } => Command::ToggleSourceRule {
                rule: SourceRule {
                    kind,
                    media: media_id,
                    start: source_in,
                    end: source_out,
                },
                add: enabled,
            },
            EditRequest::ReplaceSource {
                clip_id,
                media_id,
                source_in,
            } => self.replace_source(base, clip_id, media_id, source_in)?,
            EditRequest::SetSpeed { clip_id, speed_pct } => {
                self.set_speed(base, clip_id, speed_pct)?
            }
            EditRequest::SetAudioGain { clip_id, gain_db } => Command::SetAudioGain {
                clip: clip_id,
                gain_db,
            },
            EditRequest::SetAudioFadeIn { clip_id, duration } => Command::SetAudioFadeIn {
                clip: clip_id,
                duration,
            },
            EditRequest::SetAudioFadeOut { clip_id, duration } => Command::SetAudioFadeOut {
                clip: clip_id,
                duration,
            },
            EditRequest::SetTransition {
                clip_id,
                frames,
                kind,
            } => Command::SetTransition {
                clip: clip_id,
                frames,
                kind,
            },
            EditRequest::SetClipLook { clip_id, look } => Command::SetClipLook {
                clip: clip_id,
                look,
            },
            EditRequest::SetSpeedRamp { clip_id, ramp } => Command::SetSpeedRamp {
                clip: clip_id,
                ramp,
            },
            EditRequest::SetEffect {
                clip_id,
                effect,
                range,
            } => Command::SetEffect {
                clip: clip_id,
                effect,
                range,
            },
            EditRequest::SetMotion { clip_id, motion } => Command::SetMotion {
                clip: clip_id,
                motion,
            },
            EditRequest::SetClipAdjust { clip_id, adjust } => Command::SetClipAdjust {
                clip: clip_id,
                adjust,
            },
            EditRequest::AddTitle {
                clip_id,
                text,
                design,
                at,
                duration,
            } => Command::AddClip {
                track: T1,
                clip_id,
                content: ClipContent::Title { text, design },
                start: at,
                duration,
                protected: true,
            },
            EditRequest::SetTitle {
                clip_id,
                text,
                design,
            } => {
                if !base
                    .find_clip(clip_id)
                    .is_some_and(|(_, c)| matches!(c.content, ClipContent::Title { .. }))
                {
                    return Err(SessionError::NotATitle(clip_id));
                }
                Command::ReplaceContent {
                    clip: clip_id,
                    content: ClipContent::Title { text, design },
                }
            }
            EditRequest::SetLook { look } => Command::SetLook { look },
            EditRequest::SetAdjust { adjust } => Command::SetAdjust { adjust },
            EditRequest::SetFinish { finish } => Command::SetFinish { finish },
            EditRequest::SetBackgroundMusic {
                file_path,
                volume_db,
                start,
                shape,
            } => Command::SetBackgroundMusic {
                file_path: file_path.map(std::path::PathBuf::from),
                volume_db,
                start,
                shape,
            },
            EditRequest::SetSounds { sounds } => Command::SetSounds { sounds },
            EditRequest::SetGraphics { graphics } => Command::SetGraphics { graphics },
        })
    }
    fn add(
        &self,
        clip_id: ClipId,
        media_id: MediaId,
        at: SeqTime,
        source_in: ExactTime,
        source_out: ExactTime,
    ) -> Result<Command, SessionError> {
        let descriptor = self
            .media
            .iter()
            .find(|m| m.id == media_id)
            .ok_or(SessionError::UnknownMedia(media_id))?;
        let order = source_in
            .cmp_exact(source_out)
            .map_err(|_| SessionError::InvalidSourceRange)?;
        if source_in.validate().is_err() || source_out.validate().is_err() || !order.is_lt() {
            return Err(SessionError::InvalidSourceRange);
        }
        let delta = ExactTime::new(
            source_out
                .num
                .checked_mul(source_in.den)
                .and_then(|a| {
                    source_in
                        .num
                        .checked_mul(source_out.den)
                        .and_then(|b| a.checked_sub(b))
                })
                .ok_or(SessionError::InvalidSourceRange)?,
            source_out
                .den
                .checked_mul(source_in.den)
                .ok_or(SessionError::InvalidSourceRange)?,
        )
        .map_err(|_| SessionError::InvalidSourceRange)?;
        let flick_n = delta
            .num
            .checked_mul(i128::from(aero_core::time::FLICKS_PER_SECOND))
            .ok_or(SessionError::InexactDuration)?;
        if flick_n % delta.den != 0 {
            return Err(SessionError::InexactDuration);
        }
        let duration = i64::try_from(flick_n / delta.den)
            .map(SeqTime)
            .map_err(|_| SessionError::InexactDuration)?;
        let duration = align_duration(
            media_id,
            descriptor.frame_rate,
            self.branch.project().frame_rate,
            duration,
        )?;
        let anchor = SrcTime::new(0, descriptor.time_base);
        let offset = source_in;
        Ok(Command::AddClip {
            track: V1,
            clip_id,
            content: ClipContent::Media {
                media: media_id,
                source: SourceMap {
                    anchor,
                    offset,
                    speed_pct: aero_core::source::SPEED_NORMAL_PCT,
                },
            },
            start: at,
            duration,
            protected: true,
        })
    }
    fn replace_source(
        &self,
        base: &aero_core::model::Project,
        clip_id: ClipId,
        media_id: MediaId,
        source_in: ExactTime,
    ) -> Result<Command, SessionError> {
        let descriptor = self
            .media
            .iter()
            .find(|m| m.id == media_id)
            .ok_or(SessionError::UnknownMedia(media_id))?;
        if source_in.validate().is_err() {
            return Err(SessionError::InvalidSourceRange);
        }
        let (_, clip) = base
            .find_clip(clip_id)
            .ok_or(SessionError::InvalidSourceRange)?;
        if !matches!(clip.content, ClipContent::Media { .. }) {
            return Err(SessionError::InvalidSourceRange);
        }
        Ok(Command::ReplaceContent {
            clip: clip_id,
            content: ClipContent::Media {
                media: media_id,
                source: SourceMap {
                    anchor: SrcTime::new(0, descriptor.time_base),
                    offset: source_in,
                    speed_pct: aero_core::source::SPEED_NORMAL_PCT,
                },
            },
        })
    }
    fn set_speed(
        &self,
        base: &aero_core::model::Project,
        clip_id: ClipId,
        speed_pct: u16,
    ) -> Result<Command, SessionError> {
        let (_, clip) = base
            .find_clip(clip_id)
            .ok_or(SessionError::InvalidSourceRange)?;
        let ClipContent::Media { media, source } = &clip.content else {
            return Err(SessionError::InvalidSourceRange);
        };
        Ok(Command::ReplaceContent {
            clip: clip_id,
            content: ClipContent::Media {
                media: *media,
                source: SourceMap {
                    speed_pct,
                    ..*source
                },
            },
        })
    }
    pub fn undo(&mut self, expected_revision: Rev) -> Result<Rev, SessionError> {
        self.check_revision(expected_revision)?;
        Ok(self.branch.undo(&self.registry)?)
    }
    pub fn redo(&mut self, expected_revision: Rev) -> Result<Rev, SessionError> {
        self.check_revision(expected_revision)?;
        Ok(self.branch.redo(&self.registry)?)
    }
    pub fn revision_state(&self) -> RevisionState {
        RevisionState {
            revision: self.branch.head(),
            can_undo: self.branch.undo_depth() > 0,
            can_redo: self.branch.redo_depth() > 0,
        }
    }
    /// Number of edits that can be undone.
    pub fn undo_depth(&self) -> usize {
        self.branch.undo_depth()
    }
    pub fn media_list(&self) -> &[MediaDescriptor] {
        &self.media
    }
    /// Notes about what is on the shots, by media and position.
    pub fn shot_notes(&self) -> &[ShotNote] {
        self.notes.all()
    }
    /// Add notes, replacing earlier ones about the same part of the footage.
    /// Like the media list, notes describe the footage and not the film, so
    /// they are not part of undo.
    pub fn note_shots(&mut self, notes: Vec<ShotNote>) -> Result<(), SessionError> {
        self.notes = self.notes.with(notes, &self.media)?;
        Ok(())
    }
    /// What applies to the whole film: look, colours, finish and music.
    pub fn style(&self) -> FilmStyle {
        let project = self.branch.project();
        FilmStyle {
            look: project.look,
            adjust: project.adjust,
            finish: project.finish,
            music: project.background_music.as_ref().map(|music| FilmMusic {
                file: music
                    .file_path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
                volume_db: music.volume_db,
                start: music.start,
            }),
        }
    }
    pub fn look(&self) -> aero_core::model::CreativeLook {
        self.branch.project().look
    }
    pub fn background_music(&self) -> Option<&aero_core::model::BackgroundMusic> {
        self.branch.project().background_music.as_ref()
    }
    /// Sounds of what happens in the picture.
    pub fn sounds(&self) -> &[Sound] {
        &self.branch.project().sounds
    }
    /// Moving graphics over the picture.
    pub fn graphics(&self) -> &[Graphic] {
        &self.branch.project().graphics
    }
    pub fn timeline_view(&self) -> Result<TimelineView, SessionError> {
        let mut clips = Vec::new();
        let mut titles = Vec::new();
        for track in &self.branch.project().tracks {
            for clip in track.ordered() {
                if let ClipContent::Title { text, design } = &clip.content {
                    titles.push(TimelineTitle {
                        clip_id: clip.id,
                        text: text.clone(),
                        design: design.clone(),
                        sequence_start: clip.seq.start,
                        duration: clip.duration(),
                        protected: clip.protected,
                    });
                }
                if let ClipContent::Media { media, source } = &clip.content {
                    let source_in = source
                        .mapped_time(SeqTime::ZERO)
                        .map_err(|e| SessionError::InvalidProject(e.to_string()))?;
                    let source_out = source
                        .mapped_time(clip.duration())
                        .map_err(|e| SessionError::InvalidProject(e.to_string()))?;
                    clips.push(TimelineClip {
                        clip_id: clip.id,
                        media_id: *media,
                        sequence_start: clip.seq.start,
                        duration: clip.duration(),
                        source_in,
                        source_out,
                        speed_pct: source.speed_pct,
                        protected: clip.protected,
                        muted: clip.muted,
                        audio_gain_db: clip.audio_gain_db,
                        audio_fade_in: clip.audio_fade_in,
                        audio_fade_out: clip.audio_fade_out,
                        transition_in_frames: clip.transition_in_frames,
                        transition_kind: clip.transition_kind,
                        look: clip.look,
                        ramp: clip.ramp,
                        motion: clip.motion,
                        effect: clip.effect,
                        effect_range: clip.effect_range,
                        adjust: clip.adjust,
                    });
                }
            }
        }
        let project = self.branch.project();
        Ok(TimelineView {
            clips,
            titles,
            style: self.style(),
            sounds: project.sounds.clone(),
            graphics: project.graphics.clone(),
            pinned_ranges: project.pinned_ranges.clone(),
            source_rules: project.source_rules.clone(),
        })
    }
    /// Read-only sequence settings for renderer adapters.
    pub fn sequence_settings(&self) -> (FrameRate, Resolution) {
        (self.branch.project().frame_rate, self.resolution)
    }

    pub fn snapshot_hash(&self) -> SnapshotHash {
        snapshot_hash(self.branch.project())
    }
    pub fn set_ui_state(&mut self, ui: serde_json::Value) {
        self.ui = ui;
    }
    /// What the interface keeps with the project, such as the film's name.
    pub fn ui_state(&self) -> &serde_json::Value {
        &self.ui
    }
    pub fn save(&self, path: impl AsRef<Path>) -> Result<(), SessionError> {
        let path = path.as_ref();
        let parent = path.parent().unwrap_or_else(|| Path::new("."));
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        let temp = parent.join(format!(
            ".{name}.{}.{}.tmp",
            std::process::id(),
            TEMP_ID.fetch_add(1, Ordering::Relaxed)
        ));
        let result = (|| {
            let file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temp)?;
            let mut writer = io::BufWriter::new(file);
            serde_json::to_writer(
                &mut writer,
                &ProjectFile {
                    format_version: FORMAT_VERSION,
                    core: self.branch.project().clone(),
                    media: self.media.clone(),
                    ui: self.ui.clone(),
                    resolution: self.resolution,
                    notes: self.notes.all().to_vec(),
                },
            )?;
            writer.flush()?;
            writer.get_ref().sync_all()?;
            drop(writer);
            rotate_backup(path);
            replace_file(&temp, path)?;
            #[cfg(unix)]
            File::open(parent)?.sync_all()?;
            Ok::<_, SessionError>(())
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temp);
        }
        result
    }
    pub fn open(path: impl AsRef<Path>) -> Result<Self, SessionError> {
        Self::open_with(path, &|_| None)
    }
    /// Open a film that somebody else may have made. `instead` hears every
    /// path in it before anything uses one, and may give another for it.
    pub fn open_with(
        path: impl AsRef<Path>,
        instead: &dyn Fn(&Path) -> Option<PathBuf>,
    ) -> Result<Self, SessionError> {
        let mut value: serde_json::Value = serde_json::from_reader(File::open(path)?)?;
        judge_paths(&mut value, instead);
        let version = value
            .get("format_version")
            .and_then(serde_json::Value::as_u64)
            .and_then(|v| u32::try_from(v).ok())
            .ok_or_else(|| {
                SessionError::InvalidProject("missing or invalid format_version".into())
            })?;
        if !(1..=FORMAT_VERSION).contains(&version) {
            return Err(SessionError::UnknownFormatVersion(version));
        }
        if version == 1 && has_v2_fields(&value) {
            return Err(SessionError::InvalidProject(
                "version 1 file contains protection fields".into(),
            ));
        }
        let file: ProjectFile = serde_json::from_value(value)?;
        let mut registry = MediaRegistry::default();
        for m in &file.media {
            if registry.get(m.id).is_some() {
                return Err(SessionError::InvalidMedia);
            }
            registry.insert(media_info(m)?);
        }
        validate(&file.core, &registry).map_err(|e| SessionError::InvalidProject(e.to_string()))?;
        let notes = ShotNotes::default().with(file.notes, &file.media)?;
        let branch = Branch::new(file.core, &registry)
            .map_err(|e| SessionError::InvalidProject(e.to_string()))?;
        Ok(Self {
            notes,
            branch,
            registry,
            media: file.media,
            resolution: file.resolution,
            ui: file.ui,
        })
    }
}

/// Every path in a film file has a name that ends with `_path`.
fn judge_paths(value: &mut serde_json::Value, instead: &dyn Fn(&Path) -> Option<PathBuf>) {
    match value {
        serde_json::Value::Object(fields) => {
            // Notes of the interface are words, not files.
            for (name, field) in fields.iter_mut().filter(|(name, _)| *name != "ui") {
                match field.as_str() {
                    Some(text) if name.ends_with("_path") => {
                        if let Some(other) = instead(Path::new(text)) {
                            *field = other.to_string_lossy().into_owned().into();
                        }
                    }
                    _ => judge_paths(field, instead),
                }
            }
        }
        serde_json::Value::Array(items) => {
            for item in items {
                judge_paths(item, instead);
            }
        }
        _ => {}
    }
}

/// Shorten a source window that misses the sequence frame grid to the longest
/// duration that lands on it, always keeping the source in-point.
///
/// A speed-1 window of a mixed-rate source only ends on a sequence frame when
/// its length is a multiple of the common frame lattice: the shortest duration
/// that is a whole number of source frames *and* a whole number of sequence
/// frames (`M = b / gcd(a, b)` source frames and `K = a / gcd(a, b)` sequence
/// frames for `a = src_den * seq_num`, `b = src_num * seq_den`, the same
/// lattice the One Tap planner plans in). So a 599-frame mark of 59.94 fps
/// footage on a 29.97 fps sequence is shortened to 598 source frames (299
/// sequence frames), while a 600-frame mark is already aligned and survives
/// untouched.
///
/// Windows already on the grid, and windows whose source rate equals the
/// sequence rate, are returned unchanged. When not even one lattice step fits,
/// [`SessionError::SourceWindowTooShort`] reports the minimum instead of
/// letting core reject the clip with an opaque grid error.
fn align_duration(
    media: MediaId,
    source_rate: Rational32,
    sequence_rate: FrameRate,
    duration: SeqTime,
) -> Result<SeqTime, SessionError> {
    let grid = sequence_rate.frame_flicks();
    if duration.is_multiple_of(grid) || same_rate(source_rate, sequence_rate) {
        return Ok(duration);
    }
    // Lattice step = lcm(sequence frame, source frame) =
    // grid * flicks * src_den / gcd(grid * src_num, flicks * src_den).
    // grid and flicks are below 2^30, the rate components below 2^31, so the
    // products stay below 2^93 and the division is exact.
    let flicks = i128::from(FLICKS_PER_SECOND);
    let (src_num, src_den) = (i128::from(source_rate.num), i128::from(source_rate.den));
    let grid = i128::from(grid);
    let step = grid * flicks * src_den / gcd(grid * src_num, flicks * src_den);
    let units = i128::from(duration.0) / step;
    if units < 1 {
        let (seq_num, seq_den) = sequence_rate.fps();
        return Err(SessionError::SourceWindowTooShort {
            media,
            source_rate,
            sequence_rate: Rational32::new(
                i32::try_from(seq_num).expect("sequence rate numerator fits i32"),
                i32::try_from(seq_den).expect("sequence rate denominator fits i32"),
            ),
            requested_source_frames: reduced_fraction(
                i128::from(duration.0) * src_num,
                flicks * src_den,
            ),
            minimum_source_frames: step * src_num / (flicks * src_den),
            minimum_sequence_frames: step / grid,
        });
    }
    let aligned = units * step;
    i64::try_from(aligned)
        .map(SeqTime)
        .map_err(|_| SessionError::InvalidMedia)
}

/// Exact rate equality: `source == sequence` as rationals.
fn same_rate(source: Rational32, sequence: FrameRate) -> bool {
    let (seq_num, seq_den) = sequence.fps();
    i64::from(source.num) * seq_den == i64::from(source.den) * seq_num
}

/// `num/den` in lowest terms with a positive denominator (`den` is positive
/// here, `num` may be zero or negative); a whole count prints on its own.
fn reduced_fraction(num: i128, den: i128) -> String {
    let g = gcd(num, den);
    let (num, den) = (num / g, den / g);
    if den == 1 {
        num.to_string()
    } else {
        format!("{num}/{den}")
    }
}

fn gcd(mut a: i128, mut b: i128) -> i128 {
    a = a.abs();
    b = b.abs();
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

/// Version-1 files predate protection; any such field is malformed.
fn has_v2_fields(value: &serde_json::Value) -> bool {
    let Some(core) = value.get("core") else {
        return false;
    };
    core.get("pinned_ranges").is_some()
        || core.get("source_rules").is_some()
        || core
            .get("tracks")
            .and_then(serde_json::Value::as_array)
            .is_some_and(|tracks| {
                tracks.iter().any(|t| {
                    t.get("clips")
                        .and_then(serde_json::Value::as_object)
                        .is_some_and(|c| c.values().any(|c| c.get("protected").is_some()))
                })
            })
}

fn media_info(descriptor: &MediaDescriptor) -> Result<MediaInfo, SessionError> {
    if !descriptor.time_base.is_valid_time_base()
        || !descriptor.frame_rate.is_valid_time_base()
        || descriptor.duration.time_base != descriptor.time_base
        || descriptor.duration.ticks <= 0
        || descriptor.frame_count == 0
        || descriptor.resolution.width == 0
        || descriptor.resolution.height == 0
    {
        return Err(SessionError::InvalidMedia);
    }
    let info = MediaInfo {
        id: descriptor.id,
        time_base: descriptor.time_base,
        available_start: SrcTime::new(0, descriptor.time_base),
        available_end: descriptor.duration,
        has_video: true,
        has_audio: descriptor.has_audio,
    };
    info.validate().map_err(|_| SessionError::InvalidMedia)?;
    Ok(info)
}

#[cfg(all(test, feature = "specta"))]
mod specta_serde_tests {
    use super::*;
    use aero_core::{history::Rev, ids::ClipId};

    #[test]
    fn dto_json_uses_the_specta_string_shapes() {
        let id = serde_json::to_value(ClipId(42)).unwrap();
        assert_eq!(id, serde_json::json!("clp_000000000000002a"));
        let exact = serde_json::to_value(ExactTime::new(3, 2).unwrap()).unwrap();
        assert_eq!(exact, serde_json::json!({"num":"3","den":"2"}));
        let src = serde_json::to_value(SrcTime::new(i64::MAX, Rational32::new(1, 30_000))).unwrap();
        assert_eq!(
            src,
            serde_json::json!({"ticks":i64::MAX.to_string(),"time_base":{"num":1,"den":30_000}})
        );
        let revision = serde_json::to_value(Rev(u64::MAX)).unwrap();
        assert_eq!(revision, serde_json::json!(u64::MAX.to_string()));
        let request = serde_json::to_value(EditRequest::Append {
            clip_id: ClipId(42),
            media_id: MediaId(7),
            source_in: ExactTime::ZERO,
            source_out: ExactTime::new(3, 2).unwrap(),
        })
        .unwrap();
        assert_eq!(
            request,
            serde_json::json!({"type":"append","clip_id":"clp_000000000000002a","media_id":"med_0000000000000007","source_in":{"num":"0","den":"1"},"source_out":{"num":"3","den":"2"}})
        );
        assert_eq!(
            serde_json::to_value(FrameRate::Fps29_97).unwrap(),
            serde_json::json!("30000/1001")
        );
        assert_eq!(
            serde_json::to_value(SeqTime(9)).unwrap(),
            serde_json::json!(9)
        );
    }
}

/// Backups kept beside the project; older ones are pruned.
const BACKUPS_KEPT: usize = 10;
/// Autosave runs after every edit, so a backup is taken at most this often.
const BACKUP_MIN_AGE_SECS: u64 = 300;

/// Copy the project file about to be replaced into `backups/` next to it.
/// Best effort: a failed backup never blocks saving.
fn rotate_backup(path: &Path) {
    let _ = try_rotate_backup(path, BACKUP_MIN_AGE_SECS);
}

fn try_rotate_backup(path: &Path, min_age_secs: u64) -> io::Result<()> {
    if !path.is_file() {
        return Ok(());
    }
    let dir = path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("backups");
    fs::create_dir_all(&dir)?;
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let prefix = format!("{stem}-");
    let mut existing: Vec<(u64, PathBuf)> = fs::read_dir(&dir)?
        .filter_map(Result::ok)
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let stamp = name
                .strip_prefix(&prefix)?
                .strip_suffix(".json")?
                .parse::<u64>()
                .ok()?;
            Some((stamp, e.path()))
        })
        .collect();
    existing.sort();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    if existing
        .last()
        .is_some_and(|(stamp, _)| now.saturating_sub(*stamp) < min_age_secs)
    {
        return Ok(());
    }
    let target = dir.join(format!("{prefix}{now}.json"));
    fs::copy(path, &target)?;
    existing.retain(|(stamp, _)| *stamp != now);
    existing.push((now, target));
    while existing.len() > BACKUPS_KEPT {
        let (_, old) = existing.remove(0);
        let _ = fs::remove_file(old);
    }
    Ok(())
}

fn replace_file(temp: &Path, destination: &Path) -> io::Result<()> {
    fs::rename(temp, destination)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backups_are_throttled_and_pruned() {
        let dir = std::env::temp_dir().join(format!("aero-backup-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let project = dir.join("project.json");
        fs::write(&project, "one").unwrap();
        let count = || fs::read_dir(dir.join("backups")).unwrap().count();
        try_rotate_backup(&project, 300).unwrap();
        assert_eq!(count(), 1);
        // A second save right away does not add another backup.
        try_rotate_backup(&project, 300).unwrap();
        assert_eq!(count(), 1);
        // Pre-existing old backups are pruned down to the limit.
        let backups = dir.join("backups");
        for i in 0..15u64 {
            fs::write(backups.join(format!("project-{}.json", 1000 + i)), "old").unwrap();
        }
        try_rotate_backup(&project, 0).unwrap();
        assert_eq!(count(), BACKUPS_KEPT);
        // The original is untouched by backing up.
        assert_eq!(fs::read_to_string(&project).unwrap(), "one");
        fs::remove_dir_all(&dir).unwrap();
    }

    use aero_core::command::CommandError;
    use aero_core::model::V2;
    use aero_core::source::ExactTime;

    fn session() -> ProjectSession {
        let mut s = ProjectSession::new(
            ProjectId(1),
            FrameRate::Fps29_97,
            Resolution {
                width: 1920,
                height: 1080,
            },
        );
        s.register_media(MediaDescriptor {
            id: MediaId(2),
            original_path: "original.mp4".into(),
            proxy_path: Some("proxy.mp4".into()),
            frame_rate: Rational32::new(30_000, 1001),
            time_base: Rational32::new(1, 30_000),
            frame_count: 300,
            duration: SrcTime::new(300_000, Rational32::new(1, 30_000)),
            resolution: Resolution {
                width: 3840,
                height: 2160,
            },
            has_audio: true,
            dji_summary: Some(serde_json::json!({"model":"Mini 3"})),
            filmed_on: Some("2026-04-12".into()),
            srt_path: None,
            role: Default::default(),
        })
        .unwrap();
        s
    }
    fn sec(n: i128, d: i128) -> ExactTime {
        ExactTime::new(n, d).unwrap()
    }
    fn append(id: u64, end: i128) -> EditRequest {
        EditRequest::Append {
            clip_id: ClipId(id),
            media_id: MediaId(2),
            source_in: sec(0, 1),
            source_out: sec(end * 1001, 30_000),
        }
    }
    fn frames(n: i64) -> SeqTime {
        SeqTime(FrameRate::Fps29_97.frame_flicks() * n)
    }
    /// Session on a 29.97 sequence holding one media of `frame_rate`, long
    /// enough for `frame_count` whole source frames.
    fn mixed_session(frame_rate: Rational32, frame_count: u64) -> ProjectSession {
        let mut s = ProjectSession::new(
            ProjectId(1),
            FrameRate::Fps29_97,
            Resolution {
                width: 1920,
                height: 1080,
            },
        );
        let time_base = Rational32::new(1, 60_000);
        let ticks = i64::try_from(
            i128::from(frame_count) * i128::from(frame_rate.den) * i128::from(time_base.den)
                / (i128::from(frame_rate.num) * i128::from(time_base.num)),
        )
        .unwrap();
        s.register_media(MediaDescriptor {
            id: MediaId(2),
            original_path: "mixed.mp4".into(),
            proxy_path: None,
            frame_rate,
            time_base,
            frame_count,
            duration: SrcTime::new(ticks, time_base),
            resolution: Resolution {
                width: 3840,
                height: 2160,
            },
            has_audio: true,
            dji_summary: None,
            filmed_on: None,
            srt_path: None,
            role: Default::default(),
        })
        .unwrap();
        s
    }
    /// Start of source frame `n` of a `frame_rate` media, as the Source
    /// Monitor sends it.
    fn src_frame(n: i128, frame_rate: Rational32) -> ExactTime {
        ExactTime::new(n * i128::from(frame_rate.den), i128::from(frame_rate.num)).unwrap()
    }

    #[test]
    fn append_after_trim_in_batch_uses_trimmed_end() {
        let mut s = session();
        s.apply(Rev(0), append(3, 10)).unwrap();
        let trim = EditRequest::Trim {
            clip_id: ClipId(3),
            edge: Edge::Out,
            delta: frames(-2),
        };
        s.apply_batch(Rev(1), vec![trim.clone(), append(4, 5)])
            .expect("mixed trim+append batch must be accepted");
        let mut seq = session();
        seq.apply(Rev(0), append(3, 10)).unwrap();
        seq.apply(Rev(1), trim).unwrap();
        seq.apply(Rev(2), append(4, 5)).unwrap();
        assert_eq!(
            s.timeline_view().unwrap(),
            seq.timeline_view().unwrap(),
            "batch must place appends after in-batch edits, like sequential applies"
        );
    }

    #[test]
    fn mixed_batch_appends_follow_in_batch_insert_delete_and_move() {
        let mut s = session();
        s.apply_batch(Rev(0), vec![append(3, 10), append(4, 5), append(5, 7)])
            .unwrap();
        let before = s.snapshot_hash();
        let requests = vec![
            EditRequest::Insert {
                clip_id: ClipId(6),
                media_id: MediaId(2),
                at: frames(10),
                source_in: sec(0, 1),
                source_out: sec(4 * 1001, 30_000),
            },
            EditRequest::Delete { clip_id: ClipId(5) },
            EditRequest::Move {
                clip_id: ClipId(4),
                track_id: V2,
                at: SeqTime::ZERO,
            },
            append(7, 3),
            append(8, 2),
        ];
        assert_eq!(s.apply_batch(Rev(1), requests.clone()).unwrap(), Rev(2));
        let view = s.timeline_view().unwrap();
        let at = |id: u64| {
            view.clips
                .iter()
                .find(|c| c.clip_id == ClipId(id))
                .unwrap_or_else(|| panic!("clip {id} missing"))
        };
        assert_eq!(
            (at(7).sequence_start, at(7).duration),
            (frames(14), frames(3))
        );
        assert_eq!(
            (at(8).sequence_start, at(8).duration),
            (frames(17), frames(2))
        );
        let mut seq = session();
        seq.apply_batch(Rev(0), vec![append(3, 10), append(4, 5), append(5, 7)])
            .unwrap();
        for request in requests {
            let head = seq.revision_state().revision;
            seq.apply(head, request).unwrap();
        }
        assert_eq!(seq.timeline_view().unwrap(), view);
        assert_eq!(s.snapshot_hash(), seq.snapshot_hash());
        assert_eq!(s.undo(Rev(2)).unwrap(), Rev(3));
        assert_eq!(s.snapshot_hash(), before);
        assert_eq!(s.redo(Rev(3)).unwrap(), Rev(4));
        assert_eq!(s.timeline_view().unwrap(), view);
    }

    #[test]
    fn append_after_ripple_delete_in_batch_closes_gap_first() {
        let mut s = session();
        s.apply_batch(Rev(0), vec![append(3, 10), append(4, 5)])
            .unwrap();
        s.apply_batch(
            Rev(1),
            vec![
                EditRequest::RippleDelete {
                    track_id: V1,
                    range: SeqRange::new(frames(6), frames(15)),
                },
                append(5, 4),
            ],
        )
        .unwrap();
        let view = s.timeline_view().unwrap();
        let appended = view
            .clips
            .iter()
            .find(|c| c.clip_id == ClipId(5))
            .expect("appended clip");
        assert_eq!(
            (appended.sequence_start, appended.duration),
            (frames(6), frames(4))
        );
    }

    #[test]
    fn batch_failing_midway_commits_nothing_and_retry_is_clean() {
        let mut s = session();
        let before = s.snapshot_hash();
        assert!(matches!(
            s.apply_batch(
                Rev(0),
                vec![
                    append(3, 4),
                    append(4, 4),
                    EditRequest::Delete {
                        clip_id: ClipId(99)
                    },
                ],
            ),
            Err(SessionError::Batch(BatchError::Command {
                index: 2,
                error: CommandError::UnknownClip(ClipId(99))
            }))
        ));
        assert_eq!(s.snapshot_hash(), before);
        assert_eq!(s.revision_state().revision, Rev(0));
        assert!(s.timeline_view().unwrap().clips.is_empty());
        s.apply_batch(Rev(0), vec![append(3, 4), append(4, 4)])
            .unwrap();
        let view = s.timeline_view().unwrap();
        assert_eq!(view.clips.len(), 2);
        assert_eq!(view.clips[1].sequence_start, frames(4));
    }

    #[test]
    fn empty_and_oversized_batches_are_rejected_without_mutation() {
        let mut s = session();
        let before = s.snapshot_hash();
        assert!(matches!(
            s.apply_batch(Rev(0), vec![]),
            Err(SessionError::Batch(BatchError::Empty))
        ));
        let many: Vec<EditRequest> = (1..=MAX_BATCH_COMMANDS as u64 + 1)
            .map(|i| append(i, 1))
            .collect();
        assert!(matches!(
            s.apply_batch(Rev(0), many),
            Err(SessionError::Batch(BatchError::TooMany { count, max: MAX_BATCH_COMMANDS }))
                if count == MAX_BATCH_COMMANDS + 1
        ));
        assert_eq!(s.snapshot_hash(), before);
        assert_eq!(s.revision_state().revision, Rev(0));
    }

    #[test]
    fn stale_revision_does_not_mutate() {
        let mut s = session();
        let before = s.snapshot_hash();
        assert!(matches!(
            s.apply(Rev(9), append(3, 1)),
            Err(SessionError::StaleRevision { .. })
        ));
        assert_eq!(s.snapshot_hash(), before);
    }
    #[test]
    fn failed_batch_is_atomic() {
        let mut s = session();
        let before = s.snapshot_hash();
        let result = s.apply_batch(
            Rev(0),
            vec![
                append(3, 1),
                EditRequest::Delete {
                    clip_id: ClipId(99),
                },
            ],
        );
        assert!(result.is_err());
        assert_eq!(s.snapshot_hash(), before);
        assert_eq!(s.revision_state().revision, Rev(0));
    }
    #[test]
    fn undo_redo_restore_edits_as_one_revision() {
        let mut s = session();
        s.apply_batch(Rev(0), vec![append(3, 30), append(4, 30)])
            .unwrap();
        assert_eq!(s.timeline_view().unwrap().clips.len(), 2);
        assert_eq!(s.undo(Rev(1)).unwrap(), Rev(2));
        assert!(s.timeline_view().unwrap().clips.is_empty());
        assert_eq!(s.redo(Rev(2)).unwrap(), Rev(3));
        assert_eq!(s.timeline_view().unwrap().clips.len(), 2);
    }
    #[test]
    fn split_and_trim_preserve_exact_2997_source_map() {
        let mut s = session();
        s.apply(Rev(0), append(3, 90)).unwrap();
        let frame = SeqTime(FrameRate::Fps29_97.frame_flicks());
        s.apply(
            Rev(1),
            EditRequest::Split {
                clip_id: ClipId(3),
                at: frame,
                right_clip_id: ClipId(4),
            },
        )
        .unwrap();
        s.apply(
            Rev(2),
            EditRequest::Trim {
                clip_id: ClipId(4),
                edge: Edge::In,
                delta: frame,
            },
        )
        .unwrap();
        let timeline = s.timeline_view().unwrap();
        assert_eq!(timeline.clips[0].source_out, sec(1001, 30_000));
        assert_eq!(timeline.clips[1].source_in, sec(1001, 15_000));
    }
    #[test]
    fn save_open_round_trip_and_success_leaves_no_temp_file() {
        let mut s = session();
        s.apply(Rev(0), append(3, 60)).unwrap();
        let dir = std::env::temp_dir().join(format!(
            "aero-api-{}-{}",
            std::process::id(),
            TEMP_ID.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("project.json");
        s.save(&path).unwrap();
        let reopened = ProjectSession::open(&path).unwrap();
        assert_eq!(
            s.timeline_view().unwrap(),
            reopened.timeline_view().unwrap()
        );
        assert_eq!(s.snapshot_hash(), reopened.snapshot_hash());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn unknown_project_version_is_rejected() {
        let dir = std::env::temp_dir().join(format!("aero-api-version-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("project.json");
        fs::write(&path, r#"{"format_version":4,"core":{},"media":[],"ui":null,"resolution":{"width":1,"height":1}}"#).unwrap();
        assert!(matches!(
            ProjectSession::open(&path),
            Err(SessionError::UnknownFormatVersion(4))
        ));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn mixed_rate_append_shortens_to_the_common_frame_lattice() {
        let rate = Rational32::new(60_000, 1001);
        let mut s = mixed_session(rate, 1200);
        // 599 marked source frames: 59.94 fps only fits every second source
        // frame on a 29.97 fps sequence, so the window is shortened by one
        // source frame while keeping its in-point.
        s.apply(
            Rev(0),
            EditRequest::Append {
                clip_id: ClipId(3),
                media_id: MediaId(2),
                source_in: src_frame(0, rate),
                source_out: src_frame(599, rate),
            },
        )
        .unwrap();
        let view = s.timeline_view().unwrap();
        assert_eq!(view.clips.len(), 1);
        assert_eq!(view.clips[0].sequence_start, SeqTime::ZERO);
        assert_eq!(view.clips[0].source_in, src_frame(0, rate));
        assert_eq!(view.clips[0].source_out, src_frame(598, rate));
        assert_eq!(view.clips[0].duration, frames(299));
        // An already aligned 600-frame mark is unchanged.
        s.apply(
            Rev(1),
            EditRequest::Append {
                clip_id: ClipId(4),
                media_id: MediaId(2),
                source_in: src_frame(100, rate),
                source_out: src_frame(700, rate),
            },
        )
        .unwrap();
        let view = s.timeline_view().unwrap();
        let clip = view.clips.iter().find(|c| c.clip_id == ClipId(4)).unwrap();
        assert_eq!(clip.source_in, src_frame(100, rate));
        assert_eq!(clip.source_out, src_frame(700, rate));
        assert_eq!(clip.duration, frames(300));
        assert_eq!(clip.sequence_start, frames(299));
    }

    #[test]
    fn mixed_rate_insert_shortens_to_the_common_frame_lattice() {
        let rate = Rational32::new(60_000, 1001);
        let mut s = mixed_session(rate, 1200);
        // An aligned first clip makes its end the insertion boundary.
        s.apply(
            Rev(0),
            EditRequest::Append {
                clip_id: ClipId(3),
                media_id: MediaId(2),
                source_in: src_frame(0, rate),
                source_out: src_frame(600, rate),
            },
        )
        .unwrap();
        s.apply(
            Rev(1),
            EditRequest::Insert {
                clip_id: ClipId(4),
                media_id: MediaId(2),
                at: frames(300),
                source_in: src_frame(100, rate),
                source_out: src_frame(699, rate),
            },
        )
        .unwrap();
        let view = s.timeline_view().unwrap();
        assert_eq!(view.clips.len(), 2);
        let clip = view.clips.iter().find(|c| c.clip_id == ClipId(4)).unwrap();
        assert_eq!(clip.sequence_start, frames(300));
        assert_eq!(clip.source_in, src_frame(100, rate));
        assert_eq!(clip.source_out, src_frame(698, rate));
        assert_eq!(clip.duration, frames(299));
    }

    #[test]
    fn mixed_rate_window_below_one_lattice_step_is_a_typed_error() {
        // 60 fps source on a 29.97 sequence: one lattice step is 1001 source
        // frames (= 500 sequence frames), so a 500-frame mark cannot land.
        let rate = Rational32::new(60, 1);
        let mut s = mixed_session(rate, 3600);
        let before = s.snapshot_hash();
        let window = || EditRequest::Append {
            clip_id: ClipId(3),
            media_id: MediaId(2),
            source_in: src_frame(0, rate),
            source_out: src_frame(500, rate),
        };
        let error = s.apply(Rev(0), window()).unwrap_err();
        let message = error.to_string();
        match &error {
            SessionError::SourceWindowTooShort {
                media,
                source_rate,
                sequence_rate,
                requested_source_frames,
                minimum_source_frames,
                minimum_sequence_frames,
            } => {
                assert_eq!(*media, MediaId(2));
                assert_eq!(*source_rate, Rational32::new(60, 1));
                assert_eq!(*sequence_rate, Rational32::new(30_000, 1001));
                assert_eq!(requested_source_frames, "500");
                assert_eq!(*minimum_source_frames, 1001);
                assert_eq!(*minimum_sequence_frames, 500);
            }
            other => panic!("expected SourceWindowTooShort, got {other:?}"),
        }
        assert!(message.contains("1001 source frames"), "{message}");
        // Timeline and revision are untouched by the rejected append.
        assert_eq!(s.revision_state().revision, Rev(0));
        assert_eq!(s.snapshot_hash(), before);
        assert!(s.timeline_view().unwrap().clips.is_empty());
        // Insert of the same window fails the same way, also atomically.
        let insert = EditRequest::Insert {
            clip_id: ClipId(4),
            media_id: MediaId(2),
            at: SeqTime::ZERO,
            source_in: src_frame(0, rate),
            source_out: src_frame(500, rate),
        };
        assert!(matches!(
            s.apply(Rev(0), insert),
            Err(SessionError::SourceWindowTooShort { .. })
        ));
        assert_eq!(s.revision_state().revision, Rev(0));
        assert!(s.timeline_view().unwrap().clips.is_empty());
    }

    #[test]
    fn matching_rate_windows_keep_their_existing_behaviour() {
        let mut s = session();
        // Whole-frame windows of a matching-rate source are unchanged: exact
        // duration and exact source out-point.
        s.apply(Rev(0), append(3, 7)).unwrap();
        let clip = &s.timeline_view().unwrap().clips[0];
        assert_eq!(clip.duration, frames(7));
        assert_eq!(clip.source_out, sec(7 * 1001, 30_000));
        // A sub-frame window of the same rate is still rejected by the core
        // grid check instead of being silently shortened.
        let sub_frame = EditRequest::Append {
            clip_id: ClipId(4),
            media_id: MediaId(2),
            source_in: sec(0, 1),
            source_out: sec(1001, 60_000),
        };
        assert!(matches!(
            s.apply(Rev(1), sub_frame),
            Err(SessionError::Batch(BatchError::Command { index: 0, .. }))
        ));
        assert_eq!(s.revision_state().revision, Rev(1));
        assert_eq!(s.timeline_view().unwrap().clips.len(), 1);
    }
}
