//! Pure request identity and retry policy (ADR 0031). No ledger, IO or authority.
//!
//! Authorize the connection/grant (including revocation) **before** lookup.
//! On `Execute`, the caller checks mutation preconditions and commits the effect
//! and receipt atomically in its future store. On `Replay`, return the saved
//! effect without rechecking the current revision. These types prove neither
//! authorization nor that a receipt/effect was ever committed.

use crate::command::{Command, Edge};
use crate::history::Rev;
use crate::ids::{ClipId, DraftId, GrantId, ProjectId, TaskId, TrackId, TransactionId};
use crate::model::ClipContent;
use crate::snapshot::SnapshotHash;
use crate::time::{SeqRange, SeqTime};
use serde::{Deserialize, Serialize};

pub const RECEIPT_VERSION: u32 = 1;
/// Bumped to 3 for typed per-clip transition kinds. Version-1 and version-2
/// rows retain their previous serialized meaning (fade is the default).
pub const DIGEST_VERSION: u32 = 3;
const DIGEST_DOMAIN: &[u8] = b"aerodirector/mutation-input/v1\n";

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum ReceiptError {
    #[error("request ID is empty")]
    EmptyRequestId,
    #[error("request ID exceeds 64 Unicode scalar values")]
    LongRequestId,
    #[error("request ID contains a control or format character")]
    ControlRequestId,
    #[error("operation and namespace do not match")]
    OperationNamespaceMismatch,
    #[error("task title exceeds 256 Unicode scalar values or contains controls")]
    InvalidTitle,
    #[error("timeline_apply requires 1 to 50 Commands")]
    InvalidCommandCount,
    #[error("invalid command argument")]
    InvalidCommandArgument,
    #[error("unsupported receipt or digest version")]
    UnsupportedVersion,
    #[error("receipt input digest does not match its request")]
    InvalidDigest,
    #[error("saved effect does not match request operation/target/revision")]
    InvalidEffect,
    #[error("receipt belongs to a different project/grant/task/bootstrap namespace")]
    WrongNamespace,
    #[error("supplied receipt belongs to a different request ID")]
    WrongRequestId,
    #[error("REQUEST_ID_REUSED")]
    RequestIdReused,
}

/// Exact identity: 1..=64 Unicode scalar values, no Unicode controls. No
/// trimming, case folding or NFC normalization. At most 256 UTF-8 bytes.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct RequestId(String);
impl RequestId {
    pub fn new(value: impl Into<String>) -> Result<Self, ReceiptError> {
        let value = value.into();
        if value.is_empty() {
            return Err(ReceiptError::EmptyRequestId);
        }
        if value.chars().count() > 64 {
            return Err(ReceiptError::LongRequestId);
        }
        if value.chars().any(|c| {
            c.is_control()
                || matches!(
                    c,
                    '\u{200B}'..='\u{200F}'
                        | '\u{202A}'..='\u{202E}'
                        | '\u{2066}'..='\u{2069}'
                        | '\u{FEFF}'
                )
        }) {
            return Err(ReceiptError::ControlRequestId);
        }
        Ok(Self(value))
    }
    pub fn as_str(&self) -> &str {
        &self.0
    }
}
impl TryFrom<String> for RequestId {
    type Error = ReceiptError;
    fn try_from(value: String) -> Result<Self, Self::Error> {
        Self::new(value)
    }
}
impl From<RequestId> for String {
    fn from(value: RequestId) -> Self {
        value.0
    }
}

/// Identifier scopes only: holding these IDs confers no authorization.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Namespace {
    Bootstrap {
        project: ProjectId,
        grant: GrantId,
    },
    Task {
        project: ProjectId,
        grant: GrantId,
        task: TaskId,
    },
}

/// Current implemented task types. Unknown/future kinds are refused by serde.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskType {
    FootageSearch,
    Edit,
    CreativeDirection,
    ColorSuggestion,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
enum Input {
    TaskStart {
        task_type: TaskType,
        title: Option<String>,
    },
    TimelineApply {
        draft: DraftId,
        #[serde(with = "rev_decimal")]
        expected_rev: Rev,
        commands: Vec<ReceiptCommand>,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct RequestWire {
    namespace: Namespace,
    request_id: RequestId,
    input: Input,
}

/// Only typed supported inputs can enter the digest. Constructors validate
/// transport shape, not edit preconditions; compilation remains Command's job.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(try_from = "RequestWire", into = "RequestWire")]
pub struct Request(RequestWire);
impl TryFrom<RequestWire> for Request {
    type Error = ReceiptError;
    fn try_from(w: RequestWire) -> Result<Self, Self::Error> {
        match (&w.namespace, &w.input) {
            (Namespace::Bootstrap { .. }, Input::TaskStart { title, .. }) => {
                if title
                    .as_ref()
                    .is_some_and(|s| s.chars().count() > 256 || s.chars().any(char::is_control))
                {
                    return Err(ReceiptError::InvalidTitle);
                }
            }
            (Namespace::Task { .. }, Input::TimelineApply { commands, .. }) => {
                if !(1..=50).contains(&commands.len()) {
                    return Err(ReceiptError::InvalidCommandCount);
                }
                for cmd in commands {
                    if let ReceiptCommand::AddClip {
                        content: ClipContent::Media { source, .. },
                        ..
                    } = cmd
                        && (source.offset.validate().is_err()
                            || !source.anchor.time_base.is_valid_time_base())
                    {
                        return Err(ReceiptError::InvalidCommandArgument);
                    }
                }
            }
            _ => return Err(ReceiptError::OperationNamespaceMismatch),
        }
        Ok(Self(w))
    }
}
impl From<Request> for RequestWire {
    fn from(r: Request) -> Self {
        r.0
    }
}
impl Request {
    /// Resolve omitted task_type to FootageSearch before hashing. Title None
    /// and an explicitly empty title remain different semantic inputs.
    pub fn task_start(
        project: ProjectId,
        grant: GrantId,
        request_id: RequestId,
        task_type: Option<TaskType>,
        title: Option<String>,
    ) -> Result<Self, ReceiptError> {
        RequestWire {
            namespace: Namespace::Bootstrap { project, grant },
            request_id,
            input: Input::TaskStart {
                task_type: task_type.unwrap_or(TaskType::FootageSearch),
                title,
            },
        }
        .try_into()
    }
    pub fn timeline_apply(
        namespace: Namespace,
        request_id: RequestId,
        draft: DraftId,
        expected_rev: Rev,
        commands: Vec<Command>,
    ) -> Result<Self, ReceiptError> {
        RequestWire {
            namespace,
            request_id,
            input: Input::TimelineApply {
                draft,
                expected_rev,
                commands: commands.into_iter().map(Into::into).collect(),
            },
        }
        .try_into()
    }
    pub fn namespace(&self) -> Namespace {
        self.0.namespace
    }
    pub fn request_id(&self) -> &RequestId {
        &self.0.request_id
    }
    pub fn commands(&self) -> Option<Vec<Command>> {
        match &self.0.input {
            Input::TimelineApply { commands, .. } => {
                Some(commands.iter().cloned().map(Into::into).collect())
            }
            _ => None,
        }
    }
    /// Compact serde struct-field order; no unordered maps or arbitrary JSON.
    /// Includes operation, scope, target, expected revision, Commands and ID.
    pub fn canonical_bytes(&self) -> Vec<u8> {
        #[derive(Serialize)]
        struct Envelope<'a> {
            digest_version: u32,
            request: &'a Request,
        }
        serde_json::to_vec(&Envelope {
            digest_version: DIGEST_VERSION,
            request: self,
        })
        .expect("typed input serialization")
    }
    pub fn digest(&self) -> InputDigest {
        let mut h = blake3::Hasher::new();
        h.update(DIGEST_DOMAIN);
        h.update(&self.canonical_bytes());
        InputDigest {
            version: DIGEST_VERSION,
            hash: *h.finalize().as_bytes(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InputDigest {
    version: u32,
    hash: [u8; 32],
}
impl InputDigest {
    pub fn version(&self) -> u32 {
        self.version
    }
    pub fn hash(&self) -> &[u8; 32] {
        &self.hash
    }
}

/// Bounded typed saved result/effect, never paths, shell or raw Ops. Caller
/// supplies IDs; construction does not allocate tasks or perform edits.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum SavedEffect {
    TaskStarted {
        task: TaskId,
        task_type: TaskType,
    },
    DraftEdited {
        draft: DraftId,
        #[serde(with = "rev_decimal")]
        rev: Rev,
        transaction: TransactionId,
        snapshot_hash: SnapshotHash,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct RecordWire {
    receipt_version: u32,
    request: Request,
    digest: InputDigest,
    effect: SavedEffect,
}

/// Restore validates version, recomputed request digest and effect consistency.
/// Never pass untrusted serialized records off as proof of commit/authentication.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(try_from = "RecordWire", into = "RecordWire")]
pub struct Receipt(RecordWire);
impl From<Receipt> for RecordWire {
    fn from(r: Receipt) -> Self {
        r.0
    }
}
impl TryFrom<RecordWire> for Receipt {
    type Error = ReceiptError;
    fn try_from(w: RecordWire) -> Result<Self, Self::Error> {
        if w.receipt_version != RECEIPT_VERSION || w.digest.version != DIGEST_VERSION {
            return Err(ReceiptError::UnsupportedVersion);
        }
        if w.digest != w.request.digest() {
            return Err(ReceiptError::InvalidDigest);
        }
        match (&w.request.0.input, &w.effect) {
            (
                Input::TaskStart {
                    task_type: wanted, ..
                },
                SavedEffect::TaskStarted {
                    task_type: saved, ..
                },
            ) if wanted == saved => {}
            (
                Input::TimelineApply {
                    draft,
                    expected_rev,
                    ..
                },
                SavedEffect::DraftEdited {
                    draft: saved, rev, ..
                },
            ) if draft == saved && expected_rev.0.checked_add(1) == Some(rev.0) => {}
            _ => return Err(ReceiptError::InvalidEffect),
        }
        Ok(Self(w))
    }
}
impl Receipt {
    pub fn new(request: Request, effect: SavedEffect) -> Result<Self, ReceiptError> {
        RecordWire {
            receipt_version: RECEIPT_VERSION,
            digest: request.digest(),
            request,
            effect,
        }
        .try_into()
    }
    pub fn namespace(&self) -> Namespace {
        self.0.request.namespace()
    }
    pub fn request_id(&self) -> &RequestId {
        self.0.request.request_id()
    }
    pub fn digest(&self) -> InputDigest {
        self.0.digest
    }
    pub fn effect(&self) -> &SavedEffect {
        &self.0.effect
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Lookup<'a> {
    Execute,
    Replay(&'a SavedEffect),
}

/// Call only AFTER current auth/revocation checks, BEFORE mutation revision and
/// edit preconditions. Supplied row must be the requested namespace/key. This
/// function has no current revision, actor, authority, persistence or side effect.
pub fn lookup_after_authorization<'a>(
    request: &Request,
    existing: Option<&'a Receipt>,
) -> Result<Lookup<'a>, ReceiptError> {
    let Some(receipt) = existing else {
        return Ok(Lookup::Execute);
    };
    if request.namespace() != receipt.0.request.namespace() {
        return Err(ReceiptError::WrongNamespace);
    }
    if request.request_id() != receipt.0.request.request_id() {
        return Err(ReceiptError::WrongRequestId);
    }
    if request.digest() != receipt.0.digest {
        return Err(ReceiptError::RequestIdReused);
    }
    Ok(Lookup::Replay(&receipt.0.effect))
}

// Version-1 typed wire Commands mirror existing Command semantics without
// compiling or applying them. Large sequence/revision/index integers are
// canonical decimal strings; nested native ticks/offsets already are strings.
// NOTE: This differs from the MCP/Command JSON wire encoding where SeqTime
// values are exact JSON numbers. Any change to Command fields requires a
// corresponding update here and a DIGEST_VERSION bump to prevent serialization
// failures on older rows.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
enum ReceiptCommand {
    AddClip {
        track: TrackId,
        clip_id: ClipId,
        content: ClipContent,
        #[serde(with = "seq_decimal")]
        start: SeqTime,
        #[serde(with = "seq_decimal")]
        duration: SeqTime,
        #[serde(default = "crate::model::default_protected")]
        #[serde(skip_serializing_if = "crate::model::is_true")]
        protected: bool,
    },
    RemoveClip {
        clip: ClipId,
    },
    MoveClip {
        clip: ClipId,
        track: TrackId,
        #[serde(with = "seq_decimal")]
        start: SeqTime,
    },
    TrimClip {
        clip: ClipId,
        edge: Edge,
        #[serde(with = "seq_decimal")]
        delta: SeqTime,
    },
    SplitClip {
        clip: ClipId,
        #[serde(with = "seq_decimal")]
        at: SeqTime,
        new_clip_id: ClipId,
    },
    RippleDelete {
        track: TrackId,
        range: ReceiptRange,
    },
    Reorder {
        clip: ClipId,
        #[serde(with = "index_decimal")]
        to_index: usize,
    },
    ToggleProtection {
        clip: ClipId,
        protected: bool,
    },
    ToggleMute {
        clip: ClipId,
        muted: bool,
    },
    TogglePinnedRange {
        track: TrackId,
        seq: ReceiptRange,
        add: bool,
    },
    ToggleSourceRule {
        rule: crate::model::SourceRule,
        add: bool,
    },
    ReplaceContent {
        clip: ClipId,
        content: ClipContent,
    },
    SetAudioGain {
        clip: ClipId,
        gain_db: f64,
    },
    SetAudioFadeIn {
        clip: ClipId,
        #[serde(with = "seq_decimal")]
        duration: SeqTime,
    },
    SetAudioFadeOut {
        clip: ClipId,
        #[serde(with = "seq_decimal")]
        duration: SeqTime,
    },
    SetTransition {
        clip: ClipId,
        frames: u64,
        #[serde(default)]
        kind: crate::model::TransitionKind,
    },
    SetClipLook {
        clip: ClipId,
        look: crate::model::CreativeLook,
    },
    SetSpeedRamp {
        clip: ClipId,
        ramp: crate::style::SpeedRamp,
    },
    SetMotion {
        clip: ClipId,
        motion: crate::style::ClipMotion,
    },
    SetEffect {
        clip: ClipId,
        effect: crate::style::ClipEffect,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        range: Option<crate::time::SeqRange>,
    },
    SetClipAdjust {
        clip: ClipId,
        adjust: crate::style::ColorAdjust,
    },
    // `start` is absent when zero, so rows written before it existed keep
    // their digest.
    SetBackgroundMusic {
        file_path: Option<std::path::PathBuf>,
        volume_db: f64,
        #[serde(default, skip_serializing_if = "crate::model::is_zero_time")]
        #[serde(with = "seq_decimal")]
        start: SeqTime,
        #[serde(default, skip_serializing_if = "crate::style::is_default")]
        shape: crate::sound::MusicShape,
    },
    SetSounds {
        sounds: Vec<crate::sound::Sound>,
    },
    SetGraphics {
        graphics: Vec<crate::graphic::Graphic>,
    },
    SetLook {
        look: crate::model::CreativeLook,
    },
    SetAdjust {
        adjust: crate::style::ColorAdjust,
    },
    SetFinish {
        finish: crate::style::Finish,
    },
    Arrange {
        track: TrackId,
        clips: Vec<crate::model::Clip>,
    },
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ReceiptRange {
    #[serde(with = "seq_decimal")]
    start: SeqTime,
    #[serde(with = "seq_decimal")]
    end: SeqTime,
}
impl From<Command> for ReceiptCommand {
    fn from(c: Command) -> Self {
        match c {
            Command::AddClip {
                track,
                clip_id,
                content,
                start,
                duration,
                protected,
            } => Self::AddClip {
                track,
                clip_id,
                content,
                start,
                duration,
                protected,
            },
            Command::RemoveClip { clip } => Self::RemoveClip { clip },
            Command::MoveClip { clip, track, start } => Self::MoveClip { clip, track, start },
            Command::TrimClip { clip, edge, delta } => Self::TrimClip { clip, edge, delta },
            Command::SplitClip {
                clip,
                at,
                new_clip_id,
            } => Self::SplitClip {
                clip,
                at,
                new_clip_id,
            },
            Command::RippleDelete { track, range } => Self::RippleDelete {
                track,
                range: ReceiptRange {
                    start: range.start,
                    end: range.end,
                },
            },
            Command::Reorder { clip, to_index } => Self::Reorder { clip, to_index },
            Command::ToggleProtection { clip, protected } => {
                Self::ToggleProtection { clip, protected }
            }
            Command::ToggleMute { clip, muted } => Self::ToggleMute { clip, muted },
            Command::TogglePinnedRange { pinned, add } => Self::TogglePinnedRange {
                track: pinned.track,
                seq: ReceiptRange {
                    start: pinned.seq.start,
                    end: pinned.seq.end,
                },
                add,
            },
            Command::ToggleSourceRule { rule, add } => Self::ToggleSourceRule { rule, add },
            Command::ReplaceContent { clip, content } => Self::ReplaceContent { clip, content },
            Command::SetAudioGain { clip, gain_db } => Self::SetAudioGain { clip, gain_db },
            Command::SetAudioFadeIn { clip, duration } => Self::SetAudioFadeIn { clip, duration },
            Command::SetAudioFadeOut { clip, duration } => Self::SetAudioFadeOut { clip, duration },
            Command::SetTransition { clip, frames, kind } => {
                Self::SetTransition { clip, frames, kind }
            }
            Command::SetClipLook { clip, look } => Self::SetClipLook { clip, look },
            Command::SetSpeedRamp { clip, ramp } => Self::SetSpeedRamp { clip, ramp },
            Command::SetMotion { clip, motion } => Self::SetMotion { clip, motion },
            Command::SetEffect {
                clip,
                effect,
                range,
            } => Self::SetEffect {
                clip,
                effect,
                range,
            },
            Command::SetClipAdjust { clip, adjust } => Self::SetClipAdjust { clip, adjust },
            Command::SetBackgroundMusic {
                file_path,
                volume_db,
                start,
                shape,
            } => Self::SetBackgroundMusic {
                file_path,
                volume_db,
                start,
                shape,
            },
            Command::SetSounds { sounds } => Self::SetSounds { sounds },
            Command::SetGraphics { graphics } => Self::SetGraphics { graphics },
            Command::SetLook { look } => Self::SetLook { look },
            Command::SetAdjust { adjust } => Self::SetAdjust { adjust },
            Command::SetFinish { finish } => Self::SetFinish { finish },
            Command::Arrange { track, clips } => Self::Arrange { track, clips },
        }
    }
}
impl From<ReceiptCommand> for Command {
    fn from(c: ReceiptCommand) -> Self {
        match c {
            ReceiptCommand::AddClip {
                track,
                clip_id,
                content,
                start,
                duration,
                protected,
            } => Self::AddClip {
                track,
                clip_id,
                content,
                start,
                duration,
                protected,
            },
            ReceiptCommand::RemoveClip { clip } => Self::RemoveClip { clip },
            ReceiptCommand::MoveClip { clip, track, start } => {
                Self::MoveClip { clip, track, start }
            }
            ReceiptCommand::TrimClip { clip, edge, delta } => Self::TrimClip { clip, edge, delta },
            ReceiptCommand::SplitClip {
                clip,
                at,
                new_clip_id,
            } => Self::SplitClip {
                clip,
                at,
                new_clip_id,
            },
            ReceiptCommand::RippleDelete { track, range } => Self::RippleDelete {
                track,
                range: SeqRange {
                    start: range.start,
                    end: range.end,
                },
            },
            ReceiptCommand::Reorder { clip, to_index } => Self::Reorder { clip, to_index },
            ReceiptCommand::ToggleProtection { clip, protected } => {
                Self::ToggleProtection { clip, protected }
            }
            ReceiptCommand::ToggleMute { clip, muted } => Self::ToggleMute { clip, muted },
            ReceiptCommand::TogglePinnedRange { track, seq, add } => Self::TogglePinnedRange {
                pinned: crate::model::PinnedRange {
                    track,
                    seq: SeqRange::new(seq.start, seq.end),
                },
                add,
            },
            ReceiptCommand::ToggleSourceRule { rule, add } => Self::ToggleSourceRule { rule, add },
            ReceiptCommand::ReplaceContent { clip, content } => {
                Self::ReplaceContent { clip, content }
            }
            ReceiptCommand::SetAudioGain { clip, gain_db } => Self::SetAudioGain { clip, gain_db },
            ReceiptCommand::SetAudioFadeIn { clip, duration } => {
                Self::SetAudioFadeIn { clip, duration }
            }
            ReceiptCommand::SetAudioFadeOut { clip, duration } => {
                Self::SetAudioFadeOut { clip, duration }
            }
            ReceiptCommand::SetTransition { clip, frames, kind } => {
                Self::SetTransition { clip, frames, kind }
            }
            ReceiptCommand::SetClipLook { clip, look } => Self::SetClipLook { clip, look },
            ReceiptCommand::SetSpeedRamp { clip, ramp } => Self::SetSpeedRamp { clip, ramp },
            ReceiptCommand::SetMotion { clip, motion } => Self::SetMotion { clip, motion },
            ReceiptCommand::SetEffect {
                clip,
                effect,
                range,
            } => Self::SetEffect {
                clip,
                effect,
                range,
            },
            ReceiptCommand::SetClipAdjust { clip, adjust } => Self::SetClipAdjust { clip, adjust },
            ReceiptCommand::SetBackgroundMusic {
                file_path,
                volume_db,
                start,
                shape,
            } => Self::SetBackgroundMusic {
                file_path,
                volume_db,
                start,
                shape,
            },
            ReceiptCommand::SetSounds { sounds } => Self::SetSounds { sounds },
            ReceiptCommand::SetGraphics { graphics } => Self::SetGraphics { graphics },
            ReceiptCommand::SetLook { look } => Self::SetLook { look },
            ReceiptCommand::SetAdjust { adjust } => Self::SetAdjust { adjust },
            ReceiptCommand::SetFinish { finish } => Self::SetFinish { finish },
            ReceiptCommand::Arrange { track, clips } => Self::Arrange { track, clips },
        }
    }
}
macro_rules! decimal_adapter {
    ($module:ident, $ty:ty, $inner:ty, $unwrap:expr, $wrap:expr) => {
        mod $module {
            use super::*;
            use serde::{Deserializer, Serializer, de::Error};
            pub fn serialize<S: Serializer>(v: &$ty, s: S) -> Result<S::Ok, S::Error> {
                s.collect_str(&($unwrap)(v))
            }
            pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<$ty, D::Error> {
                let text = String::deserialize(d)?;
                let value: $inner = text.parse().map_err(D::Error::custom)?;
                if text != value.to_string() {
                    return Err(D::Error::custom("noncanonical decimal"));
                }
                Ok(($wrap)(value))
            }
        }
    };
}
decimal_adapter!(rev_decimal, Rev, u64, |v: &Rev| v.0, Rev);
decimal_adapter!(seq_decimal, SeqTime, i64, |v: &SeqTime| v.0, SeqTime);
decimal_adapter!(index_decimal, usize, usize, |v: &usize| *v, |v| v);
