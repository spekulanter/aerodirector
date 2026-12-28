//! Atomic draft batches (`Draft::prepare_apply`), `Intent::EditBatch`, history
//! state v2 and lossless v1 normalization. Golden fixtures under
//! `tests/fixtures` pin the persisted JSON; `*_v1.json` were produced by the
//! pre-batch (version 1) code, `*_v2*.json` by this version.
mod common;
use aero_core::command::{Command, CommandError, Edge};
use aero_core::history::{
    AcceptError, BatchError, Branch, BranchState, Draft, DraftState, HISTORY_STATE_VERSION, Intent,
    MAX_BATCH_COMMANDS, PreparedKind, PublishError, RestoreError, Rev,
};
use aero_core::ids::{BranchId, ClipId, DraftId, MediaId};
use aero_core::model::{ClipContent, MediaInfo, MediaRegistry, T1, V1, ValidationError};
use aero_core::op::OpGroup;
use aero_core::source::SourceMap;
use aero_core::time::{FrameRate, Rational32, SeqTime, SrcTime};
use common::*;
use proptest::prelude::*;

fn f() -> i64 {
    FrameRate::Fps25.frame_flicks()
}
pub fn title(id: u64, at: i64) -> Command {
    Command::AddClip {
        track: T1,
        clip_id: ClipId(id),
        content: ClipContent::title(format!("title {id}")),
        start: SeqTime(f() * at),
        duration: SeqTime(f() * 5),
        protected: true,
    }
}
pub fn media_clip(id: u64, at: i64, frames: i64, anchor: i64) -> Command {
    Command::AddClip {
        track: V1,
        clip_id: ClipId(id),
        content: ClipContent::Media {
            media: MediaId(1),
            source: SourceMap::new(SrcTime::new(anchor, Rational32::new(1, 90_000))),
        },
        start: SeqTime(f() * at),
        duration: SeqTime(f() * frames),
        protected: true,
    }
}
/// `n` independent title adds, ids 1..=n.
fn titles(n: u64) -> Vec<Command> {
    (1..=n).map(|i| title(i, i as i64 * 10)).collect()
}
fn setup() -> (Branch, MediaRegistry) {
    let reg = registry();
    let b = Branch::with_id(BranchId(42), new_project(FrameRate::Fps25), &reg).unwrap();
    (b, reg)
}
fn rt<T: serde::Serialize + serde::de::DeserializeOwned>(v: &T) -> T {
    serde_json::from_slice(&serde_json::to_vec(v).unwrap()).unwrap()
}
fn fixture(name: &str) -> String {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(name);
    std::fs::read_to_string(path).unwrap()
}
fn fixture_value(name: &str) -> serde_json::Value {
    serde_json::from_str(&fixture(name)).unwrap()
}
fn media_registry() -> MediaRegistry {
    let mut reg = MediaRegistry::default();
    let tb = Rational32::new(1, 90_000);
    reg.insert(MediaInfo {
        id: MediaId(1),
        time_base: tb,
        available_start: SrcTime::new(90_000, tb),
        available_end: SrcTime::new(990_000, tb),
        has_video: true,
        has_audio: false,
    });
    reg
}

/// Golden scenario: the v1 fixture branch (restored, so normalized to v2) with
/// a draft of `[Edit, EditBatch, Edit]`.
pub fn scenario() -> (Branch, Draft) {
    let reg = registry();
    let state: BranchState = serde_json::from_str(&fixture("branch_v1.json")).unwrap();
    let branch = Branch::restore(state, &reg).unwrap();
    let mut d = branch.create_draft(DraftId(9));
    d.execute(title(5, 40), &reg).unwrap();
    d.apply(
        Rev(1),
        vec![
            title(6, 50),
            Command::SplitClip {
                clip: ClipId(10),
                at: SeqTime(f() * 10),
                new_clip_id: ClipId(12),
            },
            Command::TrimClip {
                clip: ClipId(12),
                edge: Edge::Out,
                delta: SeqTime(-f() * 2),
            },
            media_clip(13, 18, 7, 0),
        ],
        &reg,
    )
    .unwrap();
    d.execute(title(7, 60), &reg).unwrap();
    (branch, d)
}

// ---- size, atomicity, progressive compilation ----

#[test]
fn batch_size_bounds_zero_one_two_fifty_and_fifty_one() {
    let (b, reg) = setup();
    let d = b.create_draft(DraftId(1));
    let before = d.export_state();
    assert_eq!(
        d.prepare_apply(Rev(0), vec![], &reg).unwrap_err(),
        BatchError::Empty
    );
    assert_eq!(
        d.prepare_apply(Rev(0), titles(MAX_BATCH_COMMANDS as u64 + 1), &reg)
            .unwrap_err(),
        BatchError::TooMany {
            count: MAX_BATCH_COMMANDS + 1,
            max: MAX_BATCH_COMMANDS
        }
    );
    // Shape errors win over a stale revision.
    assert_eq!(
        d.prepare_apply(Rev(7), titles(MAX_BATCH_COMMANDS as u64 + 1), &reg)
            .unwrap_err(),
        BatchError::TooMany {
            count: MAX_BATCH_COMMANDS + 1,
            max: MAX_BATCH_COMMANDS
        }
    );
    assert_eq!(d.export_state(), before);
    for n in [1u64, 2, 50] {
        let mut d = b.create_draft(DraftId(1));
        assert_eq!(d.apply(Rev(0), titles(n), &reg), Ok(Rev(1)));
        assert_eq!(d.edit_count(), 1);
        assert_eq!(d.project().clip_count(), n as usize);
    }
}

#[test]
fn batch_is_one_transaction_and_revision_equal_to_sequential_edits() {
    let (b, reg) = setup();
    let mut sequential = b.create_draft(DraftId(1));
    for c in titles(4) {
        sequential.execute(c, &reg).unwrap();
    }
    let mut d = b.create_draft(DraftId(1));
    let p = d.prepare_apply(Rev(0), titles(4), &reg).unwrap();
    assert_eq!(p.kind(), PreparedKind::DraftEdit);
    let next = p.next_state().unwrap();
    assert_eq!(next.head, Rev(1));
    assert_eq!(next.edits.len(), 1);
    assert!(matches!(&next.edits[0].intent, Intent::EditBatch { commands } if commands.len() == 4));
    assert_eq!(&next.project, sequential.project());
    let seq_ops = OpGroup::concat(sequential.export_state().edits.iter().map(|t| &t.ops));
    assert_eq!(p.effects(), &seq_ops);
    assert_eq!(next.edits[0].ops, seq_ops);
    // Inverse restores the base exactly.
    let mut projected = next.project.clone();
    p.inverse().apply(&mut projected).unwrap();
    assert_eq!(&projected, b.project());
    drop(p);
    d.apply(Rev(0), titles(4), &reg).unwrap();
    assert_eq!(d.snapshot_hash(), sequential.snapshot_hash());
    assert_eq!((d.head(), sequential.head()), (Rev(1), Rev(4)));
}

#[test]
fn middle_and_late_failures_are_indexed_and_leave_the_draft_unchanged() {
    let (b, reg) = setup();
    let mut d = b.create_draft(DraftId(1));
    d.execute(title(100, 1), &reg).unwrap();
    let before = d.export_state();
    let mut cmds = titles(4);
    cmds[2] = Command::RemoveClip { clip: ClipId(999) };
    assert_eq!(
        d.prepare_apply(Rev(1), cmds, &reg).unwrap_err(),
        BatchError::Command {
            index: 2,
            error: CommandError::UnknownClip(ClipId(999))
        }
    );
    let mut cmds = titles(50);
    cmds[49] = Command::RemoveClip { clip: ClipId(999) };
    assert_eq!(
        d.prepare_apply(Rev(1), cmds, &reg).unwrap_err(),
        BatchError::Command {
            index: 49,
            error: CommandError::UnknownClip(ClipId(999))
        }
    );
    // Dependent on the earlier command's progress: id reuse inside the batch.
    assert_eq!(
        d.prepare_apply(Rev(1), vec![title(1, 10), title(1, 20)], &reg)
            .unwrap_err(),
        BatchError::Command {
            index: 1,
            error: CommandError::ClipIdInUse(ClipId(1))
        }
    );
    assert_eq!(d.export_state(), before);
    assert_eq!(b.head(), Rev(0));
}

#[test]
fn per_command_no_change_and_checked_arithmetic_fail_with_their_index() {
    let (b, reg) = setup();
    let d = b.create_draft(DraftId(1));
    let no_change = Command::TrimClip {
        clip: ClipId(1),
        edge: Edge::Out,
        delta: SeqTime::ZERO,
    };
    assert_eq!(
        d.prepare_apply(Rev(0), vec![title(1, 1), no_change], &reg)
            .unwrap_err(),
        BatchError::Command {
            index: 1,
            error: CommandError::NoChange
        }
    );
    let overflow = Command::AddClip {
        track: T1,
        clip_id: ClipId(2),
        content: ClipContent::title("x"),
        start: SeqTime(i64::MAX),
        duration: SeqTime(1),
        protected: true,
    };
    assert_eq!(
        d.prepare_apply(Rev(0), vec![title(1, 1), overflow], &reg)
            .unwrap_err(),
        BatchError::Command {
            index: 1,
            error: CommandError::Overflow
        }
    );
    assert_eq!(d.edit_count(), 0);
}

#[test]
fn later_commands_depend_on_progressive_state() {
    let (b, reg) = setup();
    let cmds = vec![
        title(1, 10),
        Command::TrimClip {
            clip: ClipId(1),
            edge: Edge::Out,
            delta: SeqTime(f()),
        },
        Command::SplitClip {
            clip: ClipId(1),
            at: SeqTime(f() * 12),
            new_clip_id: ClipId(2),
        },
        Command::MoveClip {
            clip: ClipId(2),
            track: T1,
            start: SeqTime(f() * 100),
        },
    ];
    let mut d = b.create_draft(DraftId(1));
    d.apply(Rev(0), cmds.clone(), &reg).unwrap();
    assert_eq!(d.project().clip_count(), 2);
    // Each dependent command is unusable against the base state alone.
    for c in &cmds[1..] {
        assert!(matches!(
            aero_core::command::compile(c, b.project(), &reg),
            Err(CommandError::UnknownClip(_))
        ));
    }
    // Reordering breaks the dependency, with the index of the first failure.
    let mut swapped = cmds;
    swapped.swap(0, 1);
    assert!(matches!(
        b.create_draft(DraftId(2))
            .prepare_apply(Rev(0), swapped, &reg)
            .unwrap_err(),
        BatchError::Command {
            index: 0,
            error: CommandError::UnknownClip(ClipId(1))
        }
    ));
}

#[test]
fn stale_expected_revision_is_rejected_without_change() {
    let (b, reg) = setup();
    let mut d = b.create_draft(DraftId(1));
    d.apply(Rev(0), titles(2), &reg).unwrap();
    let before = d.export_state();
    for expected in [Rev(0), Rev(2), Rev(u64::MAX)] {
        assert_eq!(
            d.prepare_apply(expected, vec![title(9, 90)], &reg)
                .unwrap_err(),
            BatchError::StaleRevision {
                expected,
                actual: Rev(1)
            }
        );
    }
    assert_eq!(d.export_state(), before);
    assert_eq!(d.apply(Rev(1), vec![title(9, 90)], &reg), Ok(Rev(2)));
}

#[test]
fn net_identity_batch_succeeds_and_can_be_accepted_and_undone() {
    let (mut b, reg) = setup();
    let mut d = b.create_draft(DraftId(1));
    let cmds = vec![title(1, 10), Command::RemoveClip { clip: ClipId(1) }];
    d.apply(Rev(0), cmds, &reg).unwrap();
    assert_eq!(d.project(), b.project());
    assert_eq!(d.head(), Rev(1));
    assert_eq!(d.export_state().edits[0].ops.ops.len(), 2);
    let d = Draft::restore(rt(&d.export_state()), &b, &reg).unwrap();
    b.accept(&d, &reg).unwrap();
    assert_eq!(b.undo_depth(), 1);
    b.undo(&reg).unwrap();
    b.redo(&reg).unwrap();
    Branch::restore(rt(&b.export_state()), &reg).unwrap();
}

// ---- legacy output ----

#[test]
fn legacy_prepare_execute_still_emits_edit_and_singleton_batch_matches_effects() {
    let (b, reg) = setup();
    let d = b.create_draft(DraftId(1));
    let legacy = d.prepare_execute(title(1, 10), &reg).unwrap();
    let batch = d.prepare_apply(Rev(0), vec![title(1, 10)], &reg).unwrap();
    let (l, n) = (legacy.next_state().unwrap(), batch.next_state().unwrap());
    assert_eq!(
        l.edits[0].intent,
        Intent::Edit {
            command: title(1, 10)
        }
    );
    assert_eq!(
        serde_json::to_value(&l.edits[0].intent).unwrap()["kind"],
        "edit"
    );
    assert_eq!(
        n.edits[0].intent,
        Intent::EditBatch {
            commands: vec![title(1, 10)]
        }
    );
    assert_eq!(
        serde_json::to_value(&n.edits[0].intent).unwrap()["kind"],
        "edit_batch"
    );
    assert_eq!(legacy.effects(), batch.effects());
    assert_eq!(
        (legacy.kind(), l.head, &l.project),
        (batch.kind(), n.head, &n.project)
    );
    // Branch execution is unchanged too.
    let p = b.prepare_execute(title(1, 10), &reg).unwrap();
    assert!(matches!(
        p.next_state().unwrap().undo[0].intent,
        Intent::Edit { .. }
    ));
}

// ---- accept / undo ----

#[test]
fn accept_flattens_edit_and_batch_in_order_into_one_undo_step() {
    let reg = registry();
    let (mut b, d) = scenario();
    let base = b.project().clone();
    let (undo_before, head_before) = (b.undo_depth(), b.head());
    let p = b.prepare_accept(&d, &reg).unwrap();
    let next = p.next_state().unwrap();
    let Intent::AcceptDraft { draft, commands } = &next.undo.last().unwrap().intent else {
        panic!("expected AcceptDraft");
    };
    assert_eq!(*draft, DraftId(9));
    let mut expected = vec![title(5, 40)];
    expected.extend(match &d.export_state().edits[1].intent {
        Intent::EditBatch { commands } => commands.clone(),
        other => panic!("{other:?}"),
    });
    expected.push(title(7, 60));
    assert_eq!(commands, &expected);
    assert_eq!(commands.len(), 6);
    assert_eq!(
        p.effects(),
        &OpGroup::concat(d.export_state().edits.iter().map(|t| &t.ops))
    );
    drop(p);
    b.accept(&d, &reg).unwrap();
    assert_eq!(
        (b.undo_depth(), b.head()),
        (undo_before + 1, Rev(head_before.0 + 1))
    );
    assert_eq!(b.redo_depth(), 0);
    assert_eq!(b.project(), d.project());
    // The accepted history restores (progressive replay of flattened commands).
    let saved: BranchState = rt(&b.export_state());
    assert_eq!(saved.version, 2);
    let mut r = Branch::restore(saved, &reg).unwrap();
    r.undo(&reg).unwrap();
    assert_eq!(r.project(), &base);
    r.redo(&reg).unwrap();
    assert_eq!(r.project(), d.project());
    // Golden: persisted accepted-history format.
    let got = serde_json::to_value(b.export_state()).unwrap();
    assert_eq!(got, fixture_value("branch_v2_accepted_batch.json"));
}

#[test]
fn restore_rejects_accept_intent_in_a_draft_and_accept_binds_the_owner() {
    let reg = registry();
    let (b, d) = scenario();
    let mut state = d.export_state();
    state.edits[0].intent = Intent::AcceptDraft {
        draft: DraftId(9),
        commands: vec![title(5, 40)],
    };
    assert!(Draft::restore(state, &b, &reg).is_err());
    // A draft bound to another instance cannot be accepted; nothing changes.
    let saved = b.export_state();
    let stale = b.clone().create_draft(DraftId(3));
    assert!(matches!(
        b.prepare_accept(&stale, &reg),
        Err(AcceptError::WrongBranch)
    ));
    assert_eq!(b.export_state(), saved);
}

// ---- restore: round trip, corruption, branch rejection ----

#[test]
fn restore_round_trip_and_golden_v2_draft_format() {
    let reg = registry();
    let (b, d) = scenario();
    let state: DraftState = rt(&d.export_state());
    assert_eq!(state.version, HISTORY_STATE_VERSION);
    assert!(matches!(state.edits[1].intent, Intent::EditBatch { .. }));
    let restored = Draft::restore(state, &b, &reg).unwrap();
    assert_eq!(restored.export_state(), d.export_state());
    assert!(b.prepare_accept(&restored, &reg).is_ok());
    assert_eq!(
        serde_json::to_value(d.export_state()).unwrap(),
        fixture_value("draft_v2_batch.json")
    );
    let from_fixture: DraftState = serde_json::from_str(&fixture("draft_v2_batch.json")).unwrap();
    assert_eq!(from_fixture, d.export_state());
}

#[test]
fn corrupt_batch_commands_order_ops_and_counts_are_rejected() {
    let reg = registry();
    let (b, d) = scenario();
    let clean: DraftState = rt(&d.export_state());
    let restore = |s: DraftState| Draft::restore(s, &b, &reg).map(|_| ());
    let edit = |f: &dyn Fn(&mut Vec<Command>)| {
        let mut s = clean.clone();
        if let Intent::EditBatch { commands } = &mut s.edits[1].intent {
            f(commands);
        }
        s
    };
    // Reordered dependent commands: split now follows its trim.
    assert!(matches!(
        restore(edit(&|c| c.swap(1, 2))),
        Err(RestoreError::BatchCommand { .. })
    ));
    // Dropped command, changed command parameter, empty and bogus intent.
    assert_eq!(
        restore(edit(&|c| {
            c.pop();
        })),
        Err(RestoreError::Inconsistent("intent/effect mismatch"))
    );
    assert_eq!(
        restore(edit(&|c| c[0] = title(6, 51))),
        Err(RestoreError::Inconsistent("intent/effect mismatch"))
    );
    assert_eq!(
        restore(edit(&|c| c.clear())),
        Err(RestoreError::BatchSize(0))
    );
    // Op stream tampering: cleared, truncated, duplicated, reordered.
    for tamper in [
        (|o: &mut OpGroup| o.ops.clear()) as fn(&mut OpGroup),
        |o| {
            o.ops.pop();
        },
        |o| {
            let first = o.ops[0].clone();
            o.ops.push(first);
        },
        |o| o.ops.swap(0, 1),
    ] {
        let mut s = clean.clone();
        tamper(&mut s.edits[1].ops);
        assert!(restore(s).is_err());
    }
    // Batch downgraded to a single Edit, and draft revision count mismatch.
    let mut s = clean.clone();
    s.edits[1].intent = Intent::Edit {
        command: title(6, 50),
    };
    assert!(restore(s).is_err());
    let mut s = clean.clone();
    s.head = Rev(2);
    assert_eq!(
        restore(s),
        Err(RestoreError::Inconsistent("draft edit revision"))
    );
    // Accept intent inside a draft.
    let mut s = clean;
    s.edits[1].intent = Intent::AcceptDraft {
        draft: DraftId(9),
        commands: vec![title(6, 50)],
    };
    assert!(restore(s).is_err());
}

#[test]
fn restore_rejects_an_oversized_batch_even_with_matching_effects() {
    const MAX: u64 = MAX_BATCH_COMMANDS as u64;
    let (b, reg) = setup();
    let mut scratch = b.create_draft(DraftId(1));
    scratch.apply(Rev(0), titles(MAX), &reg).unwrap();
    scratch
        .execute(title(MAX + 1, (MAX as i64 + 1) * 10), &reg)
        .unwrap();
    let extra = scratch.export_state().edits[1].ops.clone();
    let mut s: DraftState = rt(&scratch.export_state());
    // Fold the extra command and its effect into the one batch transaction.
    let Intent::EditBatch { commands } = &mut s.edits[0].intent else {
        unreachable!()
    };
    commands.push(title(MAX + 1, (MAX as i64 + 1) * 10));
    s.edits[0].ops.ops.extend(extra.ops);
    s.edits.truncate(1);
    s.head = Rev(1);
    assert_eq!(
        Draft::restore(s, &b, &reg).map(|_| ()),
        Err(RestoreError::BatchSize(MAX_BATCH_COMMANDS + 1))
    );
}

#[test]
fn branch_history_rejects_batch_intents() {
    let reg = registry();
    let (mut b, d) = scenario();
    b.accept(&d, &reg).unwrap();
    let clean: BranchState = rt(&b.export_state());
    let Intent::AcceptDraft { commands, .. } = &clean.undo.last().unwrap().intent else {
        unreachable!()
    };
    let batch = Intent::EditBatch {
        commands: commands.clone(),
    };
    let mut s = clean.clone();
    s.undo.last_mut().unwrap().intent = batch.clone();
    assert_eq!(
        Branch::restore(s, &reg).map(|_| ()),
        Err(RestoreError::Inconsistent("batch intent in branch history"))
    );
    // Also in the redo stack (after a real undo of the accepted draft).
    b.undo(&reg).unwrap();
    let mut s: BranchState = rt(&b.export_state());
    assert!(matches!(
        s.redo.last().unwrap().intent,
        Intent::AcceptDraft { .. }
    ));
    s.redo.last_mut().unwrap().intent = batch;
    assert_eq!(
        Branch::restore(s, &reg).map(|_| ()),
        Err(RestoreError::Inconsistent("batch intent in branch history"))
    );
}

// ---- state versions ----

#[test]
fn exports_are_always_current_version() {
    let (b, reg) = setup();
    assert_eq!(b.export_state().version, 2);
    let mut d = b.create_draft(DraftId(1));
    assert_eq!(d.export_state().version, 2);
    d.apply(Rev(0), titles(2), &reg).unwrap();
    assert_eq!(d.export_state().version, 2);
}

#[test]
fn v1_branch_fixture_normalizes_losslessly_to_v2() {
    let reg = registry();
    let v1: BranchState = serde_json::from_str(&fixture("branch_v1.json")).unwrap();
    assert_eq!(v1.version, 1);
    // Pure normalization changes only the version number.
    let normalized = v1.clone().normalize().unwrap();
    assert_eq!(normalized.version, 2);
    assert_eq!(
        BranchState {
            version: 1,
            ..normalized.clone()
        },
        v1
    );
    let restored = Branch::restore(v1, &reg).unwrap();
    assert_eq!(restored.export_state(), normalized);
    assert_eq!((restored.undo_depth(), restored.redo_depth()), (3, 1));
    let mut want = fixture_value("branch_v1.json");
    want["version"] = serde_json::json!(2);
    assert_eq!(serde_json::to_value(restored.export_state()).unwrap(), want);
    // Full history is still usable after migration.
    let mut r = restored;
    r.redo(&reg).unwrap();
    while r.undo_depth() > 0 {
        r.undo(&reg).unwrap();
    }
    assert_eq!(r.project().clip_count(), 0);
}

#[test]
fn v1_draft_fixture_normalizes_losslessly_and_still_accepts() {
    let reg = registry();
    let b1: BranchState = serde_json::from_str(&fixture("branch_v1.json")).unwrap();
    let branch = Branch::restore(b1, &reg).unwrap();
    let v1: DraftState = serde_json::from_str(&fixture("draft_v1.json")).unwrap();
    assert_eq!(v1.version, 1);
    let normalized = v1.clone().normalize().unwrap();
    assert_eq!(
        DraftState {
            version: 1,
            ..normalized.clone()
        },
        v1
    );
    let mut d = Draft::restore(v1, &branch, &reg).unwrap();
    assert_eq!(d.export_state(), normalized);
    let mut want = fixture_value("draft_v1.json");
    want["version"] = serde_json::json!(2);
    assert_eq!(serde_json::to_value(d.export_state()).unwrap(), want);
    // A restored v1 draft accepts batches and is accepted strictly.
    d.apply(Rev(2), vec![title(20, 70), title(21, 80)], &reg)
        .unwrap();
    let mut b = branch;
    b.accept(&d, &reg).unwrap();
    assert_eq!(b.project(), d.project());
}

#[test]
fn legacy_v1_with_batch_unsupported_versions_and_unknown_fields_are_rejected() {
    let reg = registry();
    let (b, d) = scenario();
    let mut s = d.export_state();
    s.version = 1;
    assert_eq!(
        Draft::restore(s.clone(), &b, &reg).map(|_| ()),
        Err(RestoreError::BatchIntentInLegacyVersion(1))
    );
    assert_eq!(
        s.normalize(),
        Err(RestoreError::BatchIntentInLegacyVersion(1))
    );
    for version in [0, 3, 4, u32::MAX] {
        let mut s = d.export_state();
        s.version = version;
        assert_eq!(
            Draft::restore(s.clone(), &b, &reg).map(|_| ()),
            Err(RestoreError::UnsupportedVersion(version))
        );
        let mut bs = b.export_state();
        bs.version = version;
        assert_eq!(
            Branch::restore(bs, &reg).map(|_| ()),
            Err(RestoreError::UnsupportedVersion(version))
        );
    }
    // Strict serde stays strict: unknown fields and variants are errors.
    let mut v: serde_json::Value = fixture_value("branch_v1.json");
    v["unexpected"] = serde_json::json!(1);
    assert!(serde_json::from_value::<BranchState>(v).is_err());
    let bad = serde_json::json!({"kind": "edit_batch", "commands": [], "extra": 1});
    assert!(serde_json::from_value::<Intent>(bad).is_err());
    let bad = serde_json::json!({"kind": "edit_batches", "commands": []});
    assert!(serde_json::from_value::<Intent>(bad).is_err());
}

#[test]
fn corrupt_v1_state_is_rejected_not_silently_discarded() {
    let reg = registry();
    let mut s: BranchState = serde_json::from_str(&fixture("branch_v1.json")).unwrap();
    s.undo[0].ops.ops.clear();
    assert!(Branch::restore(s, &reg).is_err());
    let b1: BranchState = serde_json::from_str(&fixture("branch_v1.json")).unwrap();
    let branch = Branch::restore(b1, &reg).unwrap();
    let mut d: DraftState = serde_json::from_str(&fixture("draft_v1.json")).unwrap();
    d.edits.pop();
    assert!(Draft::restore(d, &branch, &reg).is_err());
}

// ---- publication ----

#[test]
fn batch_publication_is_bound_single_use_and_stale_safe() {
    let (b, reg) = setup();
    let mut d = b.create_draft(DraftId(1));
    let mut other = d.clone();
    let mut p = d.prepare_apply(Rev(0), titles(3), &reg).unwrap();
    let before = other.export_state();
    assert_eq!(other.publish(&mut p), Err(PublishError::WrongTarget));
    assert_eq!(other.export_state(), before);
    // A restored draft is another target even with equal state.
    let mut restored = Draft::restore(rt(&d.export_state()), &b, &reg).unwrap();
    assert_eq!(restored.publish(&mut p), Err(PublishError::WrongTarget));
    assert!(p.next_state().is_some());
    assert_eq!(d.publish(&mut p), Ok(Rev(1)));
    let after = d.export_state();
    assert_eq!(d.publish(&mut p), Err(PublishError::AlreadyPublished));
    assert_eq!(d.export_state(), after);
    // Stale: a second preparation from the same head loses to a first publish.
    let mut first = d.prepare_apply(Rev(1), vec![title(10, 100)], &reg).unwrap();
    let mut second = d.prepare_apply(Rev(1), vec![title(11, 110)], &reg).unwrap();
    d.publish(&mut first).unwrap();
    let saved = d.export_state();
    assert_eq!(d.publish(&mut second), Err(PublishError::Stale));
    assert_eq!(d.export_state(), saved);
    // Dropped preparations change nothing.
    drop(d.prepare_apply(Rev(2), vec![title(12, 120)], &reg).unwrap());
    assert_eq!(d.export_state(), saved);
    assert_eq!(d.apply(Rev(2), titles(0), &reg), Err(BatchError::Empty));
}

// ---- registry validation ----

#[test]
fn batch_validates_media_progressively_against_the_supplied_registry() {
    let reg = media_registry();
    let b = Branch::new(new_project(FrameRate::Fps25), &reg).unwrap();
    let d = b.create_draft(DraftId(1));
    // Valid: one second of the 10 s source, starting 1 s in.
    let ok = vec![title(1, 40), media_clip(2, 0, 25, 90_000)];
    assert!(d.prepare_apply(Rev(0), ok.clone(), &reg).is_ok());
    // Registry without the media: first media command fails, with its index.
    assert!(matches!(
        d.prepare_apply(Rev(0), ok, &MediaRegistry::default())
            .unwrap_err(),
        BatchError::Command {
            index: 1,
            error: CommandError::Invalid(ValidationError::UnknownMedia {
                clip: ClipId(2),
                media: MediaId(1)
            })
        }
    ));
    // Late source-range failure after valid commands.
    let late = vec![
        media_clip(1, 0, 25, 90_000),
        title(2, 40),
        media_clip(3, 25, 25, 920_000),
    ];
    assert!(matches!(
        d.prepare_apply(Rev(0), late, &reg).unwrap_err(),
        BatchError::Command {
            index: 2,
            error: CommandError::Invalid(ValidationError::SourceOutOfMediaRange {
                clip: ClipId(3)
            })
        }
    ));
    assert_eq!(d.edit_count(), 0);
    // Restore re-validates batch media against the current registry.
    let mut d = d;
    d.apply(Rev(0), vec![media_clip(1, 0, 25, 90_000)], &reg)
        .unwrap();
    let state: DraftState = rt(&d.export_state());
    let missing = MediaRegistry::default();
    assert!(Draft::restore(state.clone(), &b, &missing).is_err());
    assert!(Draft::restore(state, &b, &reg).is_ok());
}

// ---- property: a batch equals the sequential edits it replaces ----

proptest! {
    #![proptest_config(ProptestConfig::with_cases(CASES))]
    #[test]
    fn batch_equals_sequential_edits_and_round_trips(
        rate in rates(),
        actions in prop::collection::vec(edit_act(), 0..80),
    ) {
        let reg = registry();
        let b = Branch::new(new_project(rate), &reg).unwrap();
        let mut seq = b.create_draft(DraftId(1));
        let mut ids = Minter::default();
        let mut cmds = Vec::new();
        for a in &actions {
            if cmds.len() == MAX_BATCH_COMMANDS { break; }
            if let Some(c) = resolve(a, seq.project(), &reg, &mut ids)
                && seq.execute(c.clone(), &reg).is_ok()
            {
                cmds.push(c);
            }
        }
        let mut d = b.create_draft(DraftId(1));
        if cmds.is_empty() {
            prop_assert_eq!(d.apply(Rev(0), cmds, &reg), Err(BatchError::Empty));
        } else {
            let n = cmds.len();
            // A failing tail leaves no trace.
            if n < MAX_BATCH_COMMANDS {
                let mut bad = cmds.clone();
                bad.push(Command::RemoveClip { clip: ClipId(u64::MAX) });
                prop_assert_eq!(
                    d.prepare_apply(Rev(0), bad, &reg).unwrap_err(),
                    BatchError::Command { index: n, error: CommandError::UnknownClip(ClipId(u64::MAX)) }
                );
                prop_assert_eq!(d.edit_count(), 0);
            }
            d.apply(Rev(0), cmds, &reg).unwrap();
            prop_assert_eq!(d.project(), seq.project());
            prop_assert_eq!(d.snapshot_hash(), seq.snapshot_hash());
            prop_assert_eq!((d.head(), d.edit_count()), (Rev(1), 1));
            let want = OpGroup::concat(seq.export_state().edits.iter().map(|t| &t.ops));
            prop_assert_eq!(&d.export_state().edits[0].ops, &want);
            let restored = Draft::restore(rt(&d.export_state()), &b, &reg).unwrap();
            prop_assert_eq!(restored.export_state(), d.export_state());
            let mut main = b.clone();
            let restored = Draft::restore(rt(&d.export_state()), &main, &reg).unwrap();
            main.accept(&restored, &reg).unwrap();
            prop_assert_eq!(main.project(), seq.project());
            main.undo(&reg).unwrap();
            prop_assert_eq!(main.project(), b.project());
        }
    }
}
