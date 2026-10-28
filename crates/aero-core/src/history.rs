//! Pure transaction preparation, post-commit publication and validated history restore.
//!
//! The future single-writer actor prepares, commits the exported next state,
//! Ops/inverses, receipt and outbox atomically, then publishes and acknowledges.
//! Dropping a preparation (including after a failed durable commit) changes nothing.
//! This module performs no IO and proves no durability or human authorization.
//!
//! Preparation validates the candidate editable state against the caller-supplied
//! `MediaRegistry`. Undo/redo check the *current* registry, because Registry is
//! project-global and non-undoable (ADR 0032). A preparation that would restore or
//! reapply a clip referencing deleted, shortened or otherwise changed media is
//! rejected atomically and leaves the live branch/draft unchanged.
//!
//! Ordering contract for the future actor: the registry/source generations used
//! during preparation must remain unchanged through publication. The pure core
//! checks expected branch/draft identity and state, but it cannot detect a
//! registry change that occurred between prepare and publish. The actor must
//! serialize registry mutations with editable commits and perform both prepare
//! and publish within the same durable transaction against the same registry
//! snapshot. Rejected history is not silently lost: the caller keeps the live
//! stacks and can retry after restoring or updating media.

use crate::command::{Command, CommandError, compile};
use crate::ids::{BranchId, DraftId};
use crate::model::{MediaRegistry, Project, ValidationError, validate};
use crate::op::{OpError, OpGroup};
use crate::snapshot::{SnapshotHash, snapshot_hash};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Rev(pub u64);
#[cfg(feature = "specta")]
impl specta::Type for Rev {
    fn inline(
        map: &mut specta::TypeCollection,
        generics: specta::Generics,
    ) -> specta::datatype::DataType {
        <String as specta::Type>::inline(map, generics)
    }
}
impl Serialize for Rev {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(&self.0)
    }
}
impl<'de> Deserialize<'de> for Rev {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        if text.is_empty()
            || !text.bytes().all(|b| b.is_ascii_digit())
            || (text.len() > 1 && text.starts_with('0'))
        {
            return Err(serde::de::Error::custom(
                "revision must be a canonical u64 string",
            ));
        }
        text.parse().map(Rev).map_err(serde::de::Error::custom)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Intent {
    Edit {
        command: Command,
    },
    AcceptDraft {
        draft: DraftId,
        commands: Vec<Command>,
    },
    /// 1..=`MAX_BATCH_COMMANDS` Commands applied atomically as one draft
    /// revision. Legal only in Draft history (v2); acceptance flattens it into
    /// `AcceptDraft`, so Branch history never contains it.
    EditBatch {
        commands: Vec<Command>,
    },
}

/// Maximum Commands in one `timeline_apply` batch.
pub const MAX_BATCH_COMMANDS: usize = 50;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Transaction {
    pub intent: Intent,
    pub ops: OpGroup,
}

#[derive(Clone, Debug, PartialEq, thiserror::Error)]
pub enum PublishError {
    #[error("preparation already published")]
    AlreadyPublished,
    #[error("preparation belongs to another instance")]
    WrongTarget,
    #[error("preparation is stale")]
    Stale,
}

#[derive(Clone, Debug, PartialEq, thiserror::Error)]
pub enum HistoryError {
    #[error("nothing to undo")]
    NothingToUndo,
    #[error("nothing to redo")]
    NothingToRedo,
    #[error("editable revision exhausted")]
    RevisionExhausted,
    #[error("history corrupt: {0}")]
    Corrupt(#[from] OpError),
    #[error("prepared history state is invalid: {0}")]
    Invalid(#[from] ValidationError),
    #[error(transparent)]
    Publication(#[from] PublishError),
}

#[derive(Clone, Debug, PartialEq, thiserror::Error)]
pub enum AcceptError {
    #[error("draft is stale: based on {base:?}, main is at {head:?}")]
    Stale { base: Rev, head: Rev },
    #[error("draft has no edits")]
    Empty,
    #[error("draft does not belong to this branch")]
    WrongBranch,
    #[error("editable revision exhausted")]
    RevisionExhausted,
    #[error("draft result is invalid: {0}")]
    Invalid(#[from] ValidationError),
    #[error("draft ops do not apply: {0}")]
    Corrupt(#[from] OpError),
    #[error("draft effects differ from its snapshot")]
    SnapshotMismatch,
    #[error("draft contains a non-edit intent")]
    InvalidDraftIntent,
    #[error(transparent)]
    Publication(#[from] PublishError),
}

/// Failure of an atomic draft batch. Every failure leaves the draft unchanged.
#[derive(Clone, Debug, PartialEq, thiserror::Error)]
pub enum BatchError {
    #[error("batch has no commands")]
    Empty,
    #[error("batch has {count} commands; the maximum is {max}")]
    TooMany { count: usize, max: usize },
    #[error("stale draft revision: expected {expected:?}, draft is at {actual:?}")]
    StaleRevision { expected: Rev, actual: Rev },
    #[error("editable revision exhausted")]
    RevisionExhausted,
    /// Zero-based index of the first failing Command, compiled progressively
    /// against the state produced by the Commands before it.
    #[error("command {index} failed: {error}")]
    Command { index: usize, error: CommandError },
    #[error(transparent)]
    Publication(#[from] PublishError),
}

/// Pure control-state format, independent of the editable snapshot schema.
/// Always exported; v1 states are accepted by restore and normalized to v2.
/// v2 adds `Intent::EditBatch` to Draft history.
pub const HISTORY_STATE_VERSION: u32 = 2;
/// Previous control-state format, restorable via lossless normalization.
pub const LEGACY_HISTORY_STATE_VERSION: u32 = 1;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BranchState {
    pub version: u32,
    pub id: BranchId,
    pub project: Project,
    pub head: Rev,
    /// Oldest first; the last element is the next eligible undo.
    pub undo: Vec<Transaction>,
    /// Last element is the next eligible redo.
    pub redo: Vec<Transaction>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DraftState {
    pub version: u32,
    pub id: DraftId,
    pub base_branch: BranchId,
    pub base_rev: Rev,
    pub base_hash: SnapshotHash,
    pub base_project: Project,
    pub project: Project,
    pub head: Rev,
    pub edits: Vec<Transaction>,
}

impl BranchState {
    /// Pure, lossless version normalization: v1 becomes v2 with every other
    /// field unchanged; v2 is returned as is. No other validation happens here.
    pub fn normalize(mut self) -> Result<Self, RestoreError> {
        let batch = self
            .undo
            .iter()
            .chain(&self.redo)
            .any(|t| matches!(t.intent, Intent::EditBatch { .. }));
        self.version = normalized_version(self.version, batch)?;
        Ok(self)
    }
}

impl DraftState {
    /// See [`BranchState::normalize`]. A v1 state containing `EditBatch` is
    /// rejected, since v1 had no batch intent.
    pub fn normalize(mut self) -> Result<Self, RestoreError> {
        let batch = self
            .edits
            .iter()
            .any(|t| matches!(t.intent, Intent::EditBatch { .. }));
        self.version = normalized_version(self.version, batch)?;
        Ok(self)
    }
}

fn normalized_version(version: u32, has_batch: bool) -> Result<u32, RestoreError> {
    match version {
        LEGACY_HISTORY_STATE_VERSION if has_batch => {
            Err(RestoreError::BatchIntentInLegacyVersion(version))
        }
        LEGACY_HISTORY_STATE_VERSION | HISTORY_STATE_VERSION => Ok(HISTORY_STATE_VERSION),
        other => Err(RestoreError::UnsupportedVersion(other)),
    }
}

#[derive(Clone, Debug, PartialEq, thiserror::Error)]
pub enum RestoreError {
    #[error("unsupported history state version {0}")]
    UnsupportedVersion(u32),
    #[error("invalid project: {0}")]
    Invalid(#[from] ValidationError),
    #[error("invalid history operations: {0}")]
    Operations(#[from] OpError),
    #[error("invalid command intent: {0}")]
    Command(#[from] CommandError),
    #[error("batch command {index} is invalid: {error}")]
    BatchCommand { index: usize, error: CommandError },
    #[error("batch has {0} commands; expected 1..=50")]
    BatchSize(usize),
    #[error("batch intents require history state version 2, found {0}")]
    BatchIntentInLegacyVersion(u32),
    #[error("inconsistent history state: {0}")]
    Inconsistent(&'static str),
}

/// Durable transaction classification; undo/redo remain new revisions.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PreparedKind {
    Edit,
    Undo,
    Redo,
    AcceptDraft,
    DraftEdit,
}

/// An immutable prepared branch transaction. Neither clone nor deserialization
/// is available; a caller cannot forge its target, effects or new head.
#[derive(Debug)]
pub struct PreparedBranch {
    target: Arc<()>,
    expected: BranchState,
    next: Option<BranchState>,
    effects: OpGroup,
    kind: PreparedKind,
}
impl PreparedBranch {
    pub fn kind(&self) -> PreparedKind {
        self.kind
    }
    pub fn expected_state(&self) -> &BranchState {
        &self.expected
    }
    pub fn next_state(&self) -> Option<&BranchState> {
        self.next.as_ref()
    }
    pub fn effects(&self) -> &OpGroup {
        &self.effects
    }
    pub fn inverse(&self) -> OpGroup {
        self.effects.inverse()
    }
    pub fn expected_hash(&self) -> SnapshotHash {
        snapshot_hash(&self.expected.project)
    }
}

#[derive(Debug)]
pub struct PreparedDraft {
    target: Arc<()>,
    expected: DraftState,
    next: Option<DraftState>,
    effects: OpGroup,
    kind: PreparedKind,
}
impl PreparedDraft {
    pub fn kind(&self) -> PreparedKind {
        self.kind
    }
    pub fn expected_state(&self) -> &DraftState {
        &self.expected
    }
    pub fn next_state(&self) -> Option<&DraftState> {
        self.next.as_ref()
    }
    pub fn effects(&self) -> &OpGroup {
        &self.effects
    }
    pub fn inverse(&self) -> OpGroup {
        self.effects.inverse()
    }
    pub fn expected_hash(&self) -> SnapshotHash {
        snapshot_hash(&self.expected.project)
    }
}

#[derive(Debug)]
pub struct Branch {
    state: BranchState,
    instance: Arc<()>,
}
impl Clone for Branch {
    fn clone(&self) -> Self {
        Self {
            state: self.state.clone(),
            instance: Arc::new(()),
        }
    }
}
impl Branch {
    /// Convenience for the single main branch: identity is derived from project
    /// ID. Multi-branch callers must mint unique IDs and use `with_id`.
    pub fn new(project: Project, media: &MediaRegistry) -> Result<Self, ValidationError> {
        Self::with_id(BranchId(project.id.0), project, media)
    }
    pub fn with_id(
        id: BranchId,
        project: Project,
        media: &MediaRegistry,
    ) -> Result<Self, ValidationError> {
        validate(&project, media)?;
        Ok(Self {
            state: BranchState {
                version: HISTORY_STATE_VERSION,
                id,
                project,
                head: Rev(0),
                undo: vec![],
                redo: vec![],
            },
            instance: Arc::new(()),
        })
    }
    pub fn id(&self) -> BranchId {
        self.state.id
    }
    pub fn project(&self) -> &Project {
        &self.state.project
    }
    pub fn head(&self) -> Rev {
        self.state.head
    }
    pub fn undo_depth(&self) -> usize {
        self.state.undo.len()
    }
    pub fn redo_depth(&self) -> usize {
        self.state.redo.len()
    }
    pub fn snapshot_hash(&self) -> SnapshotHash {
        snapshot_hash(self.project())
    }
    pub fn export_state(&self) -> BranchState {
        self.state.clone()
    }
    pub fn restore(state: BranchState, media: &MediaRegistry) -> Result<Self, RestoreError> {
        let state = state.normalize()?;
        validate(&state.project, media)?;
        let depth = state
            .undo
            .len()
            .checked_add(state.redo.len())
            .ok_or(RestoreError::Inconsistent("stack size"))?;
        if u64::try_from(depth).map_err(|_| RestoreError::Inconsistent("stack size"))?
            > state.head.0
        {
            return Err(RestoreError::Inconsistent("stacks exceed revision"));
        }
        // Recover each preceding snapshot by inverse, then recompile its intent.
        // Raw Ops alone are insufficient evidence that a transaction is valid.
        let mut past = state.project.clone();
        for txn in state.undo.iter().rev() {
            txn.ops.inverse().apply(&mut past)?;
            validate(&past, media)?;
            let mut replay = past.clone();
            verify_transaction(txn, &mut replay, media, Scope::Branch)?;
        }
        let mut future = state.project.clone();
        for txn in state.redo.iter().rev() {
            verify_transaction(txn, &mut future, media, Scope::Branch)?;
        }
        Ok(Self {
            state,
            instance: Arc::new(()),
        })
    }
    fn prepared(
        &self,
        mut next: BranchState,
        effects: OpGroup,
        kind: PreparedKind,
    ) -> Result<PreparedBranch, HistoryError> {
        next.head = Rev(self
            .head()
            .0
            .checked_add(1)
            .ok_or(HistoryError::RevisionExhausted)?);
        Ok(PreparedBranch {
            target: self.instance.clone(),
            expected: self.state.clone(),
            next: Some(next),
            effects,
            kind,
        })
    }
    pub fn prepare_execute(
        &self,
        command: Command,
        media: &MediaRegistry,
    ) -> Result<PreparedBranch, CommandError> {
        if self.head().0 == u64::MAX {
            return Err(CommandError::RevisionExhausted);
        }
        let ops = compile(&command, self.project(), media)?;
        let mut next = self.state.clone();
        ops.apply(&mut next.project)?;
        validate(&next.project, media)?;
        next.undo.push(Transaction {
            intent: Intent::Edit { command },
            ops: ops.clone(),
        });
        next.redo.clear();
        // Exhaustion checked before compilation.
        Ok(self
            .prepared(next, ops, PreparedKind::Edit)
            .expect("checked revision"))
    }
    pub fn prepare_undo(&self, media: &MediaRegistry) -> Result<PreparedBranch, HistoryError> {
        let mut next = self.state.clone();
        let txn = next.undo.pop().ok_or(HistoryError::NothingToUndo)?;
        let effects = txn.ops.inverse();
        effects.apply(&mut next.project)?;
        validate(&next.project, media)?;
        next.redo.push(txn);
        self.prepared(next, effects, PreparedKind::Undo)
    }
    pub fn prepare_redo(&self, media: &MediaRegistry) -> Result<PreparedBranch, HistoryError> {
        let mut next = self.state.clone();
        let txn = next.redo.pop().ok_or(HistoryError::NothingToRedo)?;
        let effects = txn.ops.clone();
        effects.apply(&mut next.project)?;
        validate(&next.project, media)?;
        next.undo.push(txn);
        self.prepared(next, effects, PreparedKind::Redo)
    }
    /// Caller enforces human authorization outside this pure core.
    pub fn prepare_accept(
        &self,
        draft: &Draft,
        media: &MediaRegistry,
    ) -> Result<PreparedBranch, AcceptError> {
        if self.head() != draft.base_rev() {
            return Err(AcceptError::Stale {
                base: draft.base_rev(),
                head: self.head(),
            });
        }
        if self.id() != draft.state.base_branch
            || !Arc::ptr_eq(&self.instance, &draft.base_instance)
            || self.snapshot_hash() != draft.state.base_hash
        {
            return Err(AcceptError::WrongBranch);
        }
        if draft.state.edits.is_empty() {
            return Err(AcceptError::Empty);
        }
        if self.head().0 == u64::MAX {
            return Err(AcceptError::RevisionExhausted);
        }
        let effects = OpGroup::concat(draft.state.edits.iter().map(|t| &t.ops));
        let mut next = self.state.clone();
        effects.apply(&mut next.project)?;
        validate(&next.project, media)?;
        if next.project != draft.state.project {
            return Err(AcceptError::SnapshotMismatch);
        }
        let mut commands = Vec::new();
        for txn in &draft.state.edits {
            match &txn.intent {
                Intent::Edit { command } => commands.push(command.clone()),
                Intent::EditBatch { commands: batch } => commands.extend(batch.iter().cloned()),
                Intent::AcceptDraft { .. } => return Err(AcceptError::InvalidDraftIntent),
            }
        }
        next.undo.push(Transaction {
            intent: Intent::AcceptDraft {
                draft: draft.id(),
                commands,
            },
            ops: effects.clone(),
        });
        next.redo.clear();
        Ok(self
            .prepared(next, effects, PreparedKind::AcceptDraft)
            .expect("checked revision"))
    }
    /// Call only after a successful durable commit, under the same single writer.
    /// A stale/wrong-target failure after commit is an actor-ordering error: do
    /// not acknowledge or try to reuse the preparation on another instance.
    pub fn publish(&mut self, prepared: &mut PreparedBranch) -> Result<Rev, PublishError> {
        if prepared.next.is_none() {
            return Err(PublishError::AlreadyPublished);
        }
        if !Arc::ptr_eq(&self.instance, &prepared.target) {
            return Err(PublishError::WrongTarget);
        }
        if self.state != prepared.expected {
            return Err(PublishError::Stale);
        }
        self.state = prepared.next.take().expect("checked preparation");
        Ok(self.head())
    }
    pub fn execute(
        &mut self,
        command: Command,
        media: &MediaRegistry,
    ) -> Result<Rev, CommandError> {
        let mut p = self.prepare_execute(command, media)?;
        Ok(self.publish(&mut p)?)
    }
    pub fn undo(&mut self, media: &MediaRegistry) -> Result<Rev, HistoryError> {
        let mut p = self.prepare_undo(media)?;
        Ok(self.publish(&mut p)?)
    }
    pub fn redo(&mut self, media: &MediaRegistry) -> Result<Rev, HistoryError> {
        let mut p = self.prepare_redo(media)?;
        Ok(self.publish(&mut p)?)
    }
    pub fn accept(&mut self, draft: &Draft, media: &MediaRegistry) -> Result<Rev, AcceptError> {
        let mut p = self.prepare_accept(draft, media)?;
        Ok(self.publish(&mut p)?)
    }
    pub fn create_draft(&self, id: DraftId) -> Draft {
        Draft {
            state: DraftState {
                version: HISTORY_STATE_VERSION,
                id,
                base_branch: self.id(),
                base_rev: self.head(),
                base_hash: self.snapshot_hash(),
                base_project: self.project().clone(),
                project: self.project().clone(),
                head: Rev(0),
                edits: vec![],
            },
            instance: Arc::new(()),
            base_instance: self.instance.clone(),
        }
    }
}

#[derive(Debug)]
pub struct Draft {
    state: DraftState,
    instance: Arc<()>,
    base_instance: Arc<()>,
}
impl Clone for Draft {
    fn clone(&self) -> Self {
        Self {
            state: self.state.clone(),
            instance: Arc::new(()),
            base_instance: self.base_instance.clone(),
        }
    }
}
impl Draft {
    pub fn id(&self) -> DraftId {
        self.state.id
    }
    pub fn base_rev(&self) -> Rev {
        self.state.base_rev
    }
    pub fn head(&self) -> Rev {
        self.state.head
    }
    pub fn project(&self) -> &Project {
        &self.state.project
    }
    pub fn edit_count(&self) -> usize {
        self.state.edits.len()
    }
    pub fn snapshot_hash(&self) -> SnapshotHash {
        snapshot_hash(self.project())
    }
    pub fn export_state(&self) -> DraftState {
        self.state.clone()
    }
    /// Bind restored draft to its restored owner. A stale draft is restorable
    /// for review; strict acceptance still rejects its unchanged base revision.
    pub fn restore(
        state: DraftState,
        branch: &Branch,
        media: &MediaRegistry,
    ) -> Result<Self, RestoreError> {
        let state = state.normalize()?;
        if state.base_branch != branch.id()
            || state.base_project.id != branch.project().id
            || state.base_rev > branch.head()
        {
            return Err(RestoreError::Inconsistent("draft owner/base revision"));
        }
        if snapshot_hash(&state.base_project) != state.base_hash {
            return Err(RestoreError::Inconsistent("draft base hash"));
        }
        if state.base_rev == branch.head() && state.base_project != *branch.project() {
            return Err(RestoreError::Inconsistent("current draft base snapshot"));
        }
        if u64::try_from(state.edits.len()).map_err(|_| RestoreError::Inconsistent("edit count"))?
            != state.head.0
        {
            return Err(RestoreError::Inconsistent("draft edit revision"));
        }
        validate(&state.base_project, media)?;
        validate(&state.project, media)?;
        let mut replay = state.base_project.clone();
        for txn in &state.edits {
            verify_transaction(txn, &mut replay, media, Scope::Draft)?;
        }
        if replay != state.project {
            return Err(RestoreError::Inconsistent("draft result snapshot"));
        }
        Ok(Self {
            state,
            instance: Arc::new(()),
            base_instance: branch.instance.clone(),
        })
    }
    pub fn prepare_execute(
        &self,
        command: Command,
        media: &MediaRegistry,
    ) -> Result<PreparedDraft, CommandError> {
        let head = Rev(self
            .head()
            .0
            .checked_add(1)
            .ok_or(CommandError::RevisionExhausted)?);
        let ops = compile(&command, self.project(), media)?;
        let mut next = self.state.clone();
        ops.apply(&mut next.project)?;
        validate(&next.project, media)?;
        next.head = head;
        next.edits.push(Transaction {
            intent: Intent::Edit { command },
            ops: ops.clone(),
        });
        Ok(PreparedDraft {
            target: self.instance.clone(),
            expected: self.state.clone(),
            next: Some(next),
            effects: ops,
            kind: PreparedKind::DraftEdit,
        })
    }
    /// Atomically apply 1..=`MAX_BATCH_COMMANDS` Commands as one draft
    /// transaction and one revision. Commands compile progressively, each
    /// against the state produced by its predecessors and the supplied
    /// registry. `expected_rev` must equal the draft's head. Check order: batch
    /// size, revision, revision headroom, then Commands in order; the first
    /// failure is reported with its index and nothing is mutated. Each Command
    /// keeps its own `NoChange` rule; a batch whose net effect is identity is
    /// valid.
    pub fn prepare_apply(
        &self,
        expected_rev: Rev,
        commands: Vec<Command>,
        media: &MediaRegistry,
    ) -> Result<PreparedDraft, BatchError> {
        match commands.len() {
            0 => return Err(BatchError::Empty),
            n if n > MAX_BATCH_COMMANDS => {
                return Err(BatchError::TooMany {
                    count: n,
                    max: MAX_BATCH_COMMANDS,
                });
            }
            _ => {}
        }
        if expected_rev != self.head() {
            return Err(BatchError::StaleRevision {
                expected: expected_rev,
                actual: self.head(),
            });
        }
        let head = Rev(self
            .head()
            .0
            .checked_add(1)
            .ok_or(BatchError::RevisionExhausted)?);
        let mut work = self.state.project.clone();
        let mut compiled = Vec::with_capacity(commands.len());
        for (index, command) in commands.iter().enumerate() {
            let step = compile(command, &work, media).and_then(|ops| {
                ops.apply(&mut work)?;
                validate(&work, media)?;
                Ok(ops)
            });
            compiled.push(step.map_err(|error| BatchError::Command { index, error })?);
        }
        let effects = OpGroup::concat(compiled.iter());
        let mut next = self.state.clone();
        next.project = work;
        next.head = head;
        next.edits.push(Transaction {
            intent: Intent::EditBatch { commands },
            ops: effects.clone(),
        });
        Ok(PreparedDraft {
            target: self.instance.clone(),
            expected: self.state.clone(),
            next: Some(next),
            effects,
            kind: PreparedKind::DraftEdit,
        })
    }
    pub fn publish(&mut self, prepared: &mut PreparedDraft) -> Result<Rev, PublishError> {
        if prepared.next.is_none() {
            return Err(PublishError::AlreadyPublished);
        }
        if !Arc::ptr_eq(&self.instance, &prepared.target) {
            return Err(PublishError::WrongTarget);
        }
        if self.state != prepared.expected {
            return Err(PublishError::Stale);
        }
        self.state = prepared.next.take().expect("checked preparation");
        Ok(self.head())
    }
    pub fn execute(&mut self, command: Command, media: &MediaRegistry) -> Result<(), CommandError> {
        let mut p = self.prepare_execute(command, media)?;
        self.publish(&mut p)?;
        Ok(())
    }
    pub fn apply(
        &mut self,
        expected_rev: Rev,
        commands: Vec<Command>,
        media: &MediaRegistry,
    ) -> Result<Rev, BatchError> {
        let mut p = self.prepare_apply(expected_rev, commands, media)?;
        Ok(self.publish(&mut p)?)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Scope {
    /// Edit and AcceptDraft only; `EditBatch` is flattened on acceptance.
    Branch,
    /// Edit and EditBatch only.
    Draft,
}

fn verify_transaction(
    txn: &Transaction,
    project: &mut Project,
    media: &MediaRegistry,
    scope: Scope,
) -> Result<(), RestoreError> {
    let (commands, batch): (Vec<&Command>, bool) = match &txn.intent {
        Intent::Edit { command } => (vec![command], false),
        Intent::AcceptDraft { commands, .. } if scope == Scope::Branch && !commands.is_empty() => {
            (commands.iter().collect(), false)
        }
        Intent::EditBatch { commands } if scope == Scope::Draft => {
            if commands.is_empty() || commands.len() > MAX_BATCH_COMMANDS {
                return Err(RestoreError::BatchSize(commands.len()));
            }
            (commands.iter().collect(), true)
        }
        Intent::EditBatch { .. } => {
            return Err(RestoreError::Inconsistent("batch intent in branch history"));
        }
        _ => return Err(RestoreError::Inconsistent("invalid transaction intent")),
    };
    let mut compiled = Vec::new();
    for (index, command) in commands.into_iter().enumerate() {
        // Batch failures carry their index; legacy intents keep their typed errors.
        let ops = compile(command, project, media).map_err(|error| {
            if batch {
                RestoreError::BatchCommand { index, error }
            } else {
                RestoreError::Command(error)
            }
        })?;
        ops.apply(project).map_err(|error| {
            if batch {
                RestoreError::BatchCommand {
                    index,
                    error: error.into(),
                }
            } else {
                RestoreError::Operations(error)
            }
        })?;
        compiled.push(ops);
    }
    if OpGroup::concat(compiled.iter()) != txn.ops {
        return Err(RestoreError::Inconsistent("intent/effect mismatch"));
    }
    validate(project, media)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ids::{ClipId, ProjectId};
    use crate::model::{ClipContent, T1};
    use crate::time::{FrameRate, SeqTime};
    fn add() -> Command {
        Command::AddClip {
            track: T1,
            clip_id: ClipId(1),
            content: ClipContent::Title {
                text: "test".into(),
                style: Default::default(),
            },
            start: SeqTime::ZERO,
            duration: SeqTime(FrameRate::Fps25.frame_flicks()),
            protected: true,
        }
    }
    #[test]
    fn draft_revision_exhaustion_and_corrupt_accept_are_atomic() {
        let media = MediaRegistry::default();
        let branch = Branch::new(Project::new_mvp(ProjectId(1), FrameRate::Fps25), &media).unwrap();
        let mut draft = branch.create_draft(DraftId(1));
        draft.state.head = Rev(u64::MAX - 1);
        draft.execute(add(), &media).unwrap();
        assert_eq!(draft.head(), Rev(u64::MAX));
        let before = draft.export_state();
        assert_eq!(
            draft.prepare_execute(add(), &media).unwrap_err(),
            CommandError::RevisionExhausted
        );
        assert_eq!(draft.export_state(), before);
        let saved = branch.export_state();
        draft.state.project = branch.project().clone();
        assert!(matches!(
            branch.prepare_accept(&draft, &media),
            Err(AcceptError::SnapshotMismatch)
        ));
        assert_eq!(branch.export_state(), saved);
        let duplicate = draft.state.edits[0].ops.ops[0].clone();
        draft.state.edits[0].ops.ops.push(duplicate);
        assert!(matches!(
            branch.prepare_accept(&draft, &media),
            Err(AcceptError::Corrupt(_))
        ));
        assert_eq!(branch.export_state(), saved);
    }
    #[test]
    fn batch_revision_exhaustion_is_typed_and_checked_after_staleness() {
        let media = MediaRegistry::default();
        let branch = Branch::new(Project::new_mvp(ProjectId(1), FrameRate::Fps25), &media).unwrap();
        let mut draft = branch.create_draft(DraftId(1));
        draft.state.head = Rev(u64::MAX);
        let before = draft.export_state();
        assert_eq!(
            draft
                .prepare_apply(Rev(u64::MAX), vec![add()], &media)
                .unwrap_err(),
            BatchError::RevisionExhausted
        );
        assert_eq!(
            draft
                .prepare_apply(Rev(0), vec![add()], &media)
                .unwrap_err(),
            BatchError::StaleRevision {
                expected: Rev(0),
                actual: Rev(u64::MAX)
            }
        );
        assert_eq!(draft.export_state(), before);
    }
    #[test]
    fn accept_rejects_non_edit_draft_intents_atomically() {
        let media = MediaRegistry::default();
        let branch = Branch::new(Project::new_mvp(ProjectId(1), FrameRate::Fps25), &media).unwrap();
        let mut draft = branch.create_draft(DraftId(1));
        draft.execute(add(), &media).unwrap();
        draft.state.edits[0].intent = Intent::AcceptDraft {
            draft: DraftId(1),
            commands: vec![add()],
        };
        let saved = branch.export_state();
        assert!(matches!(
            branch.prepare_accept(&draft, &media),
            Err(AcceptError::InvalidDraftIntent)
        ));
        assert_eq!(branch.export_state(), saved);
    }
    #[test]
    fn revisions_serialize_losslessly_and_reject_noncanonical_values() {
        for n in [0, 1, 1u64 << 53, u64::MAX] {
            let text = serde_json::to_string(&Rev(n)).unwrap();
            assert_eq!(serde_json::from_str::<Rev>(&text).unwrap(), Rev(n));
        }
        for text in [
            "1",
            "\"01\"",
            "\"-1\"",
            "\"18446744073709551616\"",
            "\"+1\"",
            "\"\"",
        ] {
            assert!(serde_json::from_str::<Rev>(text).is_err());
        }
    }
}
