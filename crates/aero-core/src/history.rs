//! Revisions, undo/redo and strict draft acceptance (ADR 0004, ADR 0032).
//!
//! In-memory model of the per-branch stacks that the actor will persist.
//! Every committed transaction (edit, undo, redo, accept) advances the
//! editable head revision. Undo applies the inverse of the top transaction
//! and moves it to redo; redo re-applies it; a new edit clears redo.
//!
//! **Strict accept:** a draft records `base_rev`, the main head it forked
//! from. Accept requires `main.head == draft.base_rev`, commits exactly the
//! Ops compiled against that base, and is one undo step. A stale draft is
//! rejected and main is untouched; nothing is replayed or merged.

use serde::{Deserialize, Serialize};

use crate::command::{Command, CommandError, compile};
use crate::ids::DraftId;
use crate::model::{MediaRegistry, Project, ValidationError, validate};
use crate::op::{OpError, OpGroup};
use crate::snapshot::{SnapshotHash, snapshot_hash};

/// Editable head revision. Monotonic per branch.
#[derive(
    Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
#[serde(transparent)]
pub struct Rev(pub u64);

/// What a transaction did, kept as intent next to its compiled Ops.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Intent {
    Edit {
        command: Command,
    },
    AcceptDraft {
        draft: DraftId,
        commands: Vec<Command>,
    },
}

/// One undoable transaction.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Transaction {
    pub intent: Intent,
    pub ops: OpGroup,
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum HistoryError {
    #[error("nothing to undo")]
    NothingToUndo,
    #[error("nothing to redo")]
    NothingToRedo,
    #[error("history corrupt: {0}")]
    Corrupt(#[from] OpError),
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum AcceptError {
    /// Main moved since the draft was created. The UI offers Regenerate on
    /// current main or Review only.
    #[error("draft is stale: based on {base:?}, main is at {head:?}")]
    Stale { base: Rev, head: Rev },
    #[error("draft has no edits")]
    Empty,
    #[error("draft does not belong to this branch")]
    WrongBranch,
    #[error("draft result is invalid: {0}")]
    Invalid(#[from] ValidationError),
    #[error("draft ops do not apply: {0}")]
    Corrupt(#[from] OpError),
}

/// The main branch: the human-owned editable state.
#[derive(Clone, Debug)]
pub struct Branch {
    project: Project,
    head: Rev,
    undo: Vec<Transaction>,
    redo: Vec<Transaction>,
}

impl Branch {
    /// Start a branch at revision 0. `project` must be valid.
    pub fn new(project: Project, media: &MediaRegistry) -> Result<Self, ValidationError> {
        validate(&project, media)?;
        Ok(Branch {
            project,
            head: Rev(0),
            undo: Vec::new(),
            redo: Vec::new(),
        })
    }

    pub fn project(&self) -> &Project {
        &self.project
    }

    pub fn head(&self) -> Rev {
        self.head
    }

    pub fn undo_depth(&self) -> usize {
        self.undo.len()
    }

    pub fn redo_depth(&self) -> usize {
        self.redo.len()
    }

    pub fn snapshot_hash(&self) -> SnapshotHash {
        snapshot_hash(&self.project)
    }

    fn advance(&mut self) -> Rev {
        self.head = Rev(self.head.0 + 1);
        self.head
    }

    /// Compile and commit one Command as one undo step.
    pub fn execute(
        &mut self,
        command: Command,
        media: &MediaRegistry,
    ) -> Result<Rev, CommandError> {
        let ops = compile(&command, &self.project, media)?;
        ops.apply(&mut self.project)
            .expect("ops compiled against this state apply");
        self.undo.push(Transaction {
            intent: Intent::Edit { command },
            ops,
        });
        self.redo.clear();
        Ok(self.advance())
    }

    pub fn undo(&mut self) -> Result<Rev, HistoryError> {
        let txn = self.undo.pop().ok_or(HistoryError::NothingToUndo)?;
        if let Err(e) = txn.ops.inverse().apply(&mut self.project) {
            self.undo.push(txn);
            return Err(e.into());
        }
        self.redo.push(txn);
        Ok(self.advance())
    }

    pub fn redo(&mut self) -> Result<Rev, HistoryError> {
        let txn = self.redo.pop().ok_or(HistoryError::NothingToRedo)?;
        if let Err(e) = txn.ops.apply(&mut self.project) {
            self.redo.push(txn);
            return Err(e.into());
        }
        self.undo.push(txn);
        Ok(self.advance())
    }

    /// Fork a draft at the current head.
    pub fn create_draft(&self, id: DraftId) -> Draft {
        Draft {
            id,
            base_rev: self.head,
            base_hash: self.snapshot_hash(),
            project: self.project.clone(),
            edits: Vec::new(),
        }
    }

    /// Strict accept: only if main is still at the draft's base revision.
    /// Commits the draft's Ops as exactly one undo step. On any error main is
    /// unchanged and the draft remains available for review.
    pub fn accept(&mut self, draft: &Draft, media: &MediaRegistry) -> Result<Rev, AcceptError> {
        if self.head != draft.base_rev {
            return Err(AcceptError::Stale {
                base: draft.base_rev,
                head: self.head,
            });
        }
        if self.snapshot_hash() != draft.base_hash {
            return Err(AcceptError::WrongBranch);
        }
        if draft.edits.is_empty() {
            return Err(AcceptError::Empty);
        }
        let ops = OpGroup::concat(draft.edits.iter().map(|t| &t.ops));
        let mut next = self.project.clone();
        ops.apply(&mut next)?;
        validate(&next, media)?;
        self.project = next;
        let commands = draft
            .edits
            .iter()
            .filter_map(|t| match &t.intent {
                Intent::Edit { command } => Some(command.clone()),
                Intent::AcceptDraft { .. } => None,
            })
            .collect();
        self.undo.push(Transaction {
            intent: Intent::AcceptDraft {
                draft: draft.id,
                commands,
            },
            ops,
        });
        self.redo.clear();
        Ok(self.advance())
    }
}

/// An AI draft: a private working copy forked from main at `base_rev`.
#[derive(Clone, Debug)]
pub struct Draft {
    id: DraftId,
    base_rev: Rev,
    base_hash: SnapshotHash,
    project: Project,
    edits: Vec<Transaction>,
}

impl Draft {
    pub fn id(&self) -> DraftId {
        self.id
    }

    pub fn base_rev(&self) -> Rev {
        self.base_rev
    }

    pub fn project(&self) -> &Project {
        &self.project
    }

    pub fn edit_count(&self) -> usize {
        self.edits.len()
    }

    pub fn snapshot_hash(&self) -> SnapshotHash {
        snapshot_hash(&self.project)
    }

    /// Apply a Command to the draft only; main is unaffected.
    pub fn execute(&mut self, command: Command, media: &MediaRegistry) -> Result<(), CommandError> {
        let ops = compile(&command, &self.project, media)?;
        ops.apply(&mut self.project)
            .expect("ops compiled against this state apply");
        self.edits.push(Transaction {
            intent: Intent::Edit { command },
            ops,
        });
        Ok(())
    }
}
