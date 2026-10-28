//! Independent saved-snapshot oracle plus failure/restore boundary regressions.
mod common;
use aero_core::command::{Command, CommandError};
use aero_core::history::{
    AcceptError, Branch, BranchState, Draft, DraftState, HistoryError, Intent, PublishError,
    RestoreError, Rev,
};
use aero_core::ids::{BranchId, ClipId, DraftId, MediaId};
use aero_core::model::{ClipContent, MediaInfo, MediaRegistry, T1, V1, ValidationError};
use aero_core::source::SourceMap;
use aero_core::time::{FrameRate, Rational32, SeqTime, SrcTime};
use common::*;
use proptest::prelude::*;

fn add(id: u64) -> Command {
    Command::AddClip {
        track: T1,
        clip_id: ClipId(id),
        content: ClipContent::Title {
            text: format!("title {id}"),
            style: Default::default(),
        },
        start: SeqTime(FrameRate::Fps25.frame_flicks() * (id as i64) * 3),
        duration: SeqTime(FrameRate::Fps25.frame_flicks()),
        protected: true,
    }
}
fn setup() -> (Branch, MediaRegistry) {
    let reg = registry();
    let b = Branch::with_id(BranchId(42), new_project(FrameRate::Fps25), &reg).unwrap();
    (b, reg)
}
fn with_history() -> (Branch, MediaRegistry) {
    let (mut b, reg) = setup();
    for id in 1..=3 {
        b.execute(add(id), &reg).unwrap();
    }
    b.undo(&reg).unwrap();
    (b, reg)
}
fn json_branch(b: &Branch) -> BranchState {
    serde_json::from_slice(&serde_json::to_vec(&b.export_state()).unwrap()).unwrap()
}
fn json_draft(d: &Draft) -> DraftState {
    serde_json::from_slice(&serde_json::to_vec(&d.export_state()).unwrap()).unwrap()
}

#[test]
fn dropping_all_preparation_kinds_is_a_simulated_commit_failure() {
    let (b, reg) = with_history();
    let before = b.export_state();
    let mut d = b.create_draft(DraftId(1));
    let d_before = d.export_state();
    drop(d.prepare_execute(add(8), &reg).unwrap());
    assert_eq!(d.export_state(), d_before);
    d.execute(add(8), &reg).unwrap();
    drop(b.prepare_execute(add(7), &reg).unwrap());
    drop(b.prepare_undo(&reg).unwrap());
    drop(b.prepare_redo(&reg).unwrap());
    drop(b.prepare_accept(&d, &reg).unwrap());
    assert_eq!(b.export_state(), before);
}

#[test]
fn prepared_effects_and_next_state_are_the_existing_edit_semantics() {
    let (mut b, reg) = with_history();
    let before = b.export_state();
    let mut p = b.prepare_execute(add(7), &reg).unwrap();
    assert_eq!(p.expected_state(), &before);
    assert_eq!(p.expected_hash(), b.snapshot_hash());
    let mut projected = b.project().clone();
    p.effects().apply(&mut projected).unwrap();
    assert_eq!(&projected, &p.next_state().unwrap().project);
    p.inverse().apply(&mut projected).unwrap();
    assert_eq!(&projected, b.project());
    let expected = p.next_state().unwrap().clone();
    assert_eq!(b.publish(&mut p), Ok(Rev(5)));
    assert_eq!(b.export_state(), expected);
    assert_eq!(b.redo_depth(), 0);
    let saved = b.export_state();
    assert_eq!(b.publish(&mut p), Err(PublishError::AlreadyPublished));
    assert_eq!(b.export_state(), saved);
}

#[test]
fn stale_and_equal_state_different_target_publications_are_atomic() {
    let (mut b, reg) = with_history();
    let mut equal = b.clone();
    let mut p = b.prepare_redo(&reg).unwrap();
    let before = equal.export_state();
    assert_eq!(equal.publish(&mut p), Err(PublishError::WrongTarget));
    assert_eq!(equal.export_state(), before);
    let mut restored = Branch::restore(json_branch(&b), &reg).unwrap();
    assert_eq!(restored.publish(&mut p), Err(PublishError::WrongTarget));
    b.execute(add(9), &reg).unwrap();
    let saved = b.export_state();
    assert_eq!(b.publish(&mut p), Err(PublishError::Stale));
    assert_eq!(b.export_state(), saved);
    assert!(p.next_state().is_some());
}

#[test]
fn draft_publication_is_bound_single_use_and_stale_safe() {
    let (b, reg) = setup();
    let mut d = b.create_draft(DraftId(1));
    let mut other = d.clone();
    let mut p = d.prepare_execute(add(1), &reg).unwrap();
    let before = other.export_state();
    assert_eq!(other.publish(&mut p), Err(PublishError::WrongTarget));
    assert_eq!(other.export_state(), before);
    d.publish(&mut p).unwrap();
    let after = d.export_state();
    assert_eq!(d.publish(&mut p), Err(PublishError::AlreadyPublished));
    assert_eq!(d.export_state(), after);
    let mut stale = d.prepare_execute(add(2), &reg).unwrap();
    d.execute(add(3), &reg).unwrap();
    let saved = d.export_state();
    assert_eq!(d.publish(&mut stale), Err(PublishError::Stale));
    assert_eq!(d.export_state(), saved);
    assert_eq!(b.head(), Rev(0));
}

#[test]
fn strict_accept_checks_target_then_commits_one_undo_step() {
    let (mut b, reg) = with_history();
    let before = b.export_state();
    let mut d = b.create_draft(DraftId(1));
    d.execute(add(7), &reg).unwrap();
    d.execute(add(8), &reg).unwrap();
    let independent = Branch::with_id(b.id(), b.project().clone(), &reg).unwrap();
    // Same head and snapshot, distinct instance, including a cloned branch.
    let copy = b.clone();
    assert!(matches!(
        copy.prepare_accept(&d, &reg),
        Err(AcceptError::WrongBranch)
    ));
    assert!(independent.prepare_accept(&d, &reg).is_err());
    let mut p = b.prepare_accept(&d, &reg).unwrap();
    b.publish(&mut p).unwrap();
    assert_eq!(b.undo_depth(), before.undo.len() + 1);
    assert_eq!(b.redo_depth(), 0);
    assert_eq!(b.snapshot_hash(), d.snapshot_hash());
    b.undo(&reg).unwrap();
    assert_eq!(b.project(), &before.project);
    b.redo(&reg).unwrap();
    assert_eq!(b.snapshot_hash(), d.snapshot_hash());
    Branch::restore(json_branch(&b), &reg).unwrap();
}

#[test]
fn stale_and_empty_accept_leave_state_unchanged() {
    let (mut b, reg) = setup();
    let mut d = b.create_draft(DraftId(1));
    assert!(matches!(
        b.prepare_accept(&d, &reg),
        Err(AcceptError::Empty)
    ));
    d.execute(add(1), &reg).unwrap();
    b.execute(add(2), &reg).unwrap();
    b.undo(&reg).unwrap();
    let saved = b.export_state();
    assert!(matches!(
        b.prepare_accept(&d, &reg),
        Err(AcceptError::Stale { .. })
    ));
    assert_eq!(b.export_state(), saved);
}

#[test]
fn registry_updates_do_not_advance_head_or_stale_preparation() {
    let (mut b, mut reg) = setup();
    let mut p = b.prepare_execute(add(1), &reg).unwrap();
    reg.insert(reg.get(aero_core::ids::MediaId(1)).unwrap().clone());
    assert_eq!(b.head(), Rev(0));
    b.publish(&mut p).unwrap();
    assert_eq!(b.head(), Rev(1));
}

#[test]
fn revision_max_all_branch_paths_fail_atomically() {
    let (b, reg) = with_history();
    let mut state = json_branch(&b);
    state.head = Rev(u64::MAX - 1);
    let mut b = Branch::restore(state, &reg).unwrap();
    b.redo(&reg).unwrap();
    assert_eq!(b.head(), Rev(u64::MAX));
    let before = b.export_state();
    assert_eq!(
        b.prepare_execute(add(9), &reg).unwrap_err(),
        CommandError::RevisionExhausted
    );
    assert_eq!(
        b.prepare_undo(&reg).unwrap_err(),
        HistoryError::RevisionExhausted
    );
    let mut d = b.create_draft(DraftId(2));
    d.execute(add(9), &reg).unwrap();
    assert_eq!(
        b.prepare_accept(&d, &reg).unwrap_err(),
        AcceptError::RevisionExhausted
    );
    assert_eq!(b.export_state(), before);
    let mut state = before;
    state.head = Rev(u64::MAX - 1);
    let mut b = Branch::restore(state, &reg).unwrap();
    b.undo(&reg).unwrap();
    let before = b.export_state();
    assert_eq!(
        b.prepare_redo(&reg).unwrap_err(),
        HistoryError::RevisionExhausted
    );
    assert_eq!(b.export_state(), before);
}

#[test]
fn restore_round_trip_keeps_nonempty_redo_and_multiple_draft_edits() {
    let (b, reg) = with_history();
    let restored = Branch::restore(json_branch(&b), &reg).unwrap();
    assert_eq!(restored.export_state(), b.export_state());
    let mut d = b.create_draft(DraftId(1));
    d.execute(add(7), &reg).unwrap();
    d.execute(add(8), &reg).unwrap();
    let d2 = Draft::restore(json_draft(&d), &restored, &reg).unwrap();
    assert_eq!(d2.export_state(), d.export_state());
    assert!(restored.prepare_accept(&d2, &reg).is_ok());
    assert!(restored.prepare_accept(&d, &reg).is_err());
}

#[test]
fn stale_draft_can_restore_for_review_without_acceptance() {
    let (mut b, reg) = setup();
    let mut d = b.create_draft(DraftId(1));
    d.execute(add(7), &reg).unwrap();
    b.execute(add(8), &reg).unwrap();
    let restored = Branch::restore(json_branch(&b), &reg).unwrap();
    let d = Draft::restore(json_draft(&d), &restored, &reg).unwrap();
    assert!(matches!(
        restored.prepare_accept(&d, &reg),
        Err(AcceptError::Stale { .. })
    ));
}

#[test]
fn corrupt_branch_versions_stacks_effects_and_intent_are_rejected() {
    let (b, reg) = with_history();
    let clean = json_branch(&b);
    let mut s = clean.clone();
    s.version += 1;
    assert!(matches!(
        Branch::restore(s, &reg),
        Err(RestoreError::UnsupportedVersion(_))
    ));
    let mut s = clean.clone();
    s.head = Rev(0);
    assert!(Branch::restore(s, &reg).is_err());
    let mut s = clean.clone();
    s.undo[0].ops.ops.clear();
    assert!(Branch::restore(s, &reg).is_err());
    let mut s = clean.clone();
    s.undo[0].intent = Intent::Edit { command: add(99) };
    assert!(Branch::restore(s, &reg).is_err());
    let mut s = clean.clone();
    s.redo[0].ops.ops.clear();
    assert!(Branch::restore(s, &reg).is_err());
    let mut s = clean.clone();
    s.undo.swap(0, 1); // Independent edits commute, so order is valid.
    assert!(Branch::restore(s, &reg).is_ok());
    let mut s = clean;
    s.project.tracks[0].id = T1;
    assert!(Branch::restore(s, &reg).is_err());
    let mut json = serde_json::to_value(b.export_state()).unwrap();
    json["unexpected"] = serde_json::json!(true);
    assert!(serde_json::from_value::<BranchState>(json).is_err());
}

#[test]
fn corrupt_draft_base_snapshot_hash_identity_and_history_are_rejected() {
    let (b, reg) = setup();
    let mut d = b.create_draft(DraftId(1));
    d.execute(add(7), &reg).unwrap();
    d.execute(add(8), &reg).unwrap();
    let clean = json_draft(&d);
    let mut s = clean.clone();
    s.version += 1;
    assert!(Draft::restore(s, &b, &reg).is_err());
    let mut s = clean.clone();
    s.base_hash.0[0] ^= 1;
    assert!(Draft::restore(s, &b, &reg).is_err());
    let mut s = clean.clone();
    s.base_branch = BranchId(100);
    assert!(Draft::restore(s, &b, &reg).is_err());
    let mut s = clean.clone();
    s.base_rev = Rev(100);
    assert!(Draft::restore(s, &b, &reg).is_err());
    let mut s = clean.clone();
    s.project = s.base_project.clone();
    assert!(Draft::restore(s, &b, &reg).is_err());
    let mut s = clean.clone();
    s.edits[0].ops.ops.clear();
    assert!(Draft::restore(s, &b, &reg).is_err());
    let mut s = clean.clone();
    s.head = Rev(1);
    assert!(Draft::restore(s, &b, &reg).is_err());
    let mut s = clean;
    s.edits[0].intent = Intent::AcceptDraft {
        draft: DraftId(2),
        commands: vec![add(7)],
    };
    assert!(Draft::restore(s, &b, &reg).is_err());
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(CASES))]
    /// Save the actual full snapshots before serialization. The oracle does
    /// not replay saved Ops or recompile Commands to predict restore outcomes.
    #[test]
    fn restored_undo_redo_walk_matches_pre_save_snapshot_oracle(rate in rates(), actions in acts(35)) {
        let reg = registry();
        let mut b = Branch::new(new_project(rate), &reg).unwrap();
        let mut ids = Minter::default();
        let mut path = vec![b.project().clone()];
        for action in &actions {
            match action {
                Act::Undo => { let _ = b.undo(&reg); }
                Act::Redo => { let _ = b.redo(&reg); }
                _ => {
                    if let Some(cmd) = resolve(action, b.project(), &reg, &mut ids) {
                        let depth = b.undo_depth();
                        if b.execute(cmd, &reg).is_ok() {
                            path.truncate(depth + 1);
                            path.push(b.project().clone());
                        }
                    }
                }
            }
            prop_assert_eq!(b.project(), &path[b.undo_depth()]);
        }
        let saved = json_branch(&b);
        let mut restored = Branch::restore(saved.clone(), &reg).unwrap();
        prop_assert_eq!(restored.export_state(), saved);
        while restored.undo_depth() > 0 {
            let before = restored.export_state();
            let prepared = restored.prepare_undo(&reg).unwrap();
            prop_assert_eq!(restored.export_state(), before);
            drop(prepared);
            restored.undo(&reg).unwrap();
            prop_assert_eq!(restored.project(), &path[restored.undo_depth()]);
        }
        while restored.redo_depth() > 0 {
            restored.redo(&reg).unwrap();
            prop_assert_eq!(restored.project(), &path[restored.undo_depth()]);
        }
    }
    #[test]
    fn multi_edit_draft_restore_and_accept_undo_matches_base(rate in rates(), actions in acts(25)) {
        let reg = registry();
        let b = Branch::new(new_project(rate), &reg).unwrap();
        let base = b.project().clone();
        let mut d = b.create_draft(DraftId(1));
        let mut ids = Minter::default();
        for action in &actions {
            if let Some(cmd) = resolve(action, d.project(), &reg, &mut ids) {
                let _ = d.execute(cmd, &reg);
            }
        }
        let mut restored = Branch::restore(json_branch(&b), &reg).unwrap();
        let d = Draft::restore(json_draft(&d), &restored, &reg).unwrap();
        if d.edit_count() > 0 {
            restored.accept(&d, &reg).unwrap();
            prop_assert_eq!(restored.undo_depth(), 1);
            prop_assert_eq!(restored.project(), d.project());
            restored.undo(&reg).unwrap();
            prop_assert_eq!(restored.project(), &base);
        }
    }
}

#[test]
fn restore_checks_maps_media_and_key_identity_even_in_hidden_history() {
    use aero_core::ids::MediaId;
    use aero_core::model::V1;
    use aero_core::source::SourceMap;
    use aero_core::time::{Rational32, SrcTime};
    let (mut b, reg) = setup();
    b.execute(
        Command::AddClip {
            track: V1,
            clip_id: ClipId(1),
            content: ClipContent::Media {
                media: MediaId(1),
                source: SourceMap::new(SrcTime::new(0, Rational32::new(1, 90_000))),
            },
            start: SeqTime::ZERO,
            duration: SeqTime(FrameRate::Fps25.frame_flicks()),
            protected: true,
        },
        &reg,
    )
    .unwrap();
    let clean = json_branch(&b);
    let mut s = clean.clone();
    let c = s
        .project
        .track_mut(V1)
        .unwrap()
        .clips
        .get_mut(&ClipId(1))
        .unwrap();
    if let ClipContent::Media { source, .. } = &mut c.content {
        source.offset.den = 0;
    }
    assert!(matches!(
        Branch::restore(s, &reg),
        Err(RestoreError::Invalid(_))
    ));
    let mut s = clean;
    s.project
        .track_mut(V1)
        .unwrap()
        .clips
        .get_mut(&ClipId(1))
        .unwrap()
        .id = ClipId(2);
    assert!(matches!(
        Branch::restore(s, &reg),
        Err(RestoreError::Invalid(_))
    ));
    b.execute(Command::RemoveClip { clip: ClipId(1) }, &reg)
        .unwrap();
    assert_eq!(b.project().clip_count(), 0);
    assert!(Branch::restore(json_branch(&b), &MediaRegistry::default()).is_err());
    // Undo the removal then insertion: the absent media also lives in redo.
    b.undo(&reg).unwrap();
    b.undo(&reg).unwrap();
    assert_eq!(b.project().clip_count(), 0);
    assert!(Branch::restore(json_branch(&b), &MediaRegistry::default()).is_err());
}

#[test]
fn restore_rejects_reordered_dependent_undo_and_redo_stacks() {
    let (mut b, reg) = setup();
    b.execute(add(1), &reg).unwrap();
    b.execute(Command::RemoveClip { clip: ClipId(1) }, &reg)
        .unwrap();
    let mut s = json_branch(&b);
    s.undo.swap(0, 1);
    assert!(Branch::restore(s, &reg).is_err());
    b.undo(&reg).unwrap();
    b.undo(&reg).unwrap();
    let mut s = json_branch(&b);
    s.redo.swap(0, 1);
    assert!(Branch::restore(s, &reg).is_err());
}

/// Registry fixture for undo/redo validation regressions: one 10-second 1/90000
/// video source with a non-zero start, enough for one second of 25 fps clips.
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

fn add_media(id: u64, start_frames: i64, frames: i64) -> Command {
    let f = FrameRate::Fps25.frame_flicks();
    Command::AddClip {
        track: V1,
        clip_id: ClipId(id),
        content: ClipContent::Media {
            media: MediaId(1),
            source: SourceMap::new(SrcTime::new(90_000, Rational32::new(1, 90_000))),
        },
        start: SeqTime(start_frames * f),
        duration: SeqTime(frames * f),
        protected: true,
    }
}

#[test]
fn undo_restores_clip_only_while_media_still_present_and_in_range() {
    let reg = media_registry();
    let mut b = Branch::new(common::new_project(FrameRate::Fps25), &reg).unwrap();
    b.execute(add_media(1, 0, 25), &reg).unwrap();
    b.execute(Command::RemoveClip { clip: ClipId(1) }, &reg)
        .unwrap();
    let saved = b.export_state();

    // Deleting the registry entry makes undo restore an unknown-media clip.
    let missing = MediaRegistry::default();
    assert!(matches!(
        b.prepare_undo(&missing).unwrap_err(),
        HistoryError::Invalid(ValidationError::UnknownMedia {
            clip: ClipId(1),
            media: MediaId(1)
        })
    ));
    assert_eq!(
        b.undo(&missing).unwrap_err().to_string(),
        b.prepare_undo(&missing).unwrap_err().to_string()
    );
    assert_eq!(b.export_state(), saved);

    // Shortening the available range so the restored clip is out of range.
    let mut short = MediaRegistry::default();
    let tb = Rational32::new(1, 90_000);
    short.insert(MediaInfo {
        id: MediaId(1),
        time_base: tb,
        available_start: SrcTime::new(90_000, tb),
        available_end: SrcTime::new(150_000, tb), // less than one second
        has_video: true,
        has_audio: false,
    });
    assert!(matches!(
        b.prepare_undo(&short).unwrap_err(),
        HistoryError::Invalid(ValidationError::SourceOutOfMediaRange { clip: ClipId(1) })
    ));
    assert_eq!(b.export_state(), saved);

    // With the original registry unchanged, undo succeeds and preserves phase.
    b.undo(&reg).unwrap();
    assert_eq!(b.project().clip_count(), 1);
    let clip = b.project().find_clip(ClipId(1)).unwrap().1;
    assert_eq!(clip.seq.start, SeqTime::ZERO);
    assert_eq!(clip.seq.end, SeqTime(25 * FrameRate::Fps25.frame_flicks()));
    if let ClipContent::Media { source, .. } = &clip.content {
        assert_eq!(source.anchor.ticks, 90_000);
    } else {
        panic!("expected media clip");
    }
}

#[test]
fn redo_reapplies_clip_only_while_media_still_present_and_in_range() {
    let reg = media_registry();
    let mut b = Branch::new(common::new_project(FrameRate::Fps25), &reg).unwrap();
    b.execute(add_media(1, 0, 25), &reg).unwrap();
    b.undo(&reg).unwrap();
    let saved = b.export_state();

    let missing = MediaRegistry::default();
    assert!(matches!(
        b.prepare_redo(&missing).unwrap_err(),
        HistoryError::Invalid(ValidationError::UnknownMedia {
            clip: ClipId(1),
            media: MediaId(1)
        })
    ));
    assert_eq!(b.export_state(), saved);

    let mut short = MediaRegistry::default();
    let tb = Rational32::new(1, 90_000);
    short.insert(MediaInfo {
        id: MediaId(1),
        time_base: tb,
        available_start: SrcTime::new(90_000, tb),
        available_end: SrcTime::new(150_000, tb),
        has_video: true,
        has_audio: false,
    });
    assert!(matches!(
        b.prepare_redo(&short).unwrap_err(),
        HistoryError::Invalid(ValidationError::SourceOutOfMediaRange { clip: ClipId(1) })
    ));
    assert_eq!(b.export_state(), saved);

    b.redo(&reg).unwrap();
    assert_eq!(b.project().clip_count(), 1);
}

#[test]
fn prepare_execute_defensively_validates_candidate_state() {
    // Regression for the MINOR finding: prepare_execute validates the cloned
    // candidate after applying compiled Ops, mapping failures through
    // CommandError::Invalid. The normal success path is preserved; undo/redo
    // tests above exercise the ValidationError mapping for history paths.
    let reg = media_registry();
    let mut b = Branch::new(common::new_project(FrameRate::Fps25), &reg).unwrap();
    let before = b.export_state();
    let mut p = b.prepare_execute(add_media(1, 0, 25), &reg).unwrap();
    assert_eq!(b.export_state(), before);
    b.publish(&mut p).unwrap();
    assert_eq!(b.project().clip_count(), 1);

    let mut d = b.create_draft(DraftId(1));
    let d_before = d.export_state();
    let mut p = d.prepare_execute(add_media(2, 25, 25), &reg).unwrap();
    assert_eq!(d.export_state(), d_before);
    d.publish(&mut p).unwrap();
    assert_eq!(d.project().clip_count(), 2);
}
