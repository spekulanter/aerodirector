//! Property tests for Commands, Ops, undo/redo and strict draft acceptance.
//! Each property runs `common::CASES` (1000) random cases.

mod common;

use aero_core::command::{Command, compile};
use aero_core::history::{AcceptError, Branch};
use aero_core::ids::DraftId;
use aero_core::model::{ClipContent, validate};
use aero_core::snapshot::{canonical_bytes, from_canonical_bytes, snapshot_hash};
use common::*;
use proptest::prelude::*;

proptest! {
    #![proptest_config(ProptestConfig::with_cases(CASES))]

    /// apply ∘ inverse = identity for every compiled Command, every committed
    /// state satisfies the invariants (no V1 overlaps or gaps, sources inside
    /// media), and undo/redo walk back and forth through identical hashes.
    #[test]
    fn edits_are_invertible_and_history_restores_hashes(
        rate in rates(),
        acts in acts(50),
    ) {
        let reg = registry();
        let mut b = Branch::new(new_project(rate), &reg).unwrap();
        let mut ids = Minter::default();
        // path[d] = expected hash at undo depth d along the current history.
        let mut path = vec![b.snapshot_hash()];

        for a in &acts {
            let before = b.snapshot_hash();
            let depth = b.undo_depth();
            match a {
                Act::Undo => {
                    if b.undo(&reg).is_ok() {
                        prop_assert_eq!(b.snapshot_hash(), path[depth - 1]);
                    } else {
                        prop_assert_eq!(depth, 0);
                    }
                }
                Act::Redo => {
                    if b.redo(&reg).is_ok() {
                        prop_assert_eq!(b.snapshot_hash(), path[depth + 1]);
                    } else {
                        prop_assert_eq!(path.len(), depth + 1);
                    }
                }
                _ => {
                    let Some(cmd) = resolve(a, b.project(), &reg, &mut ids) else { continue };
                    match compile(&cmd, b.project(), &reg) {
                        Ok(ops) => {
                            let mut p = b.project().clone();
                            ops.apply(&mut p).unwrap();
                            let after = snapshot_hash(&p);
                            prop_assert_ne!(after, before);
                            check_invariants(&p, &reg).map_err(TestCaseError::fail)?;
                            ops.inverse().apply(&mut p).unwrap();
                            prop_assert_eq!(snapshot_hash(&p), before, "inverse not identity for {:?}", cmd);
                            prop_assert_eq!(&p, b.project());

                            let head = b.head();
                            b.execute(cmd, &reg).unwrap();
                            prop_assert_eq!(b.head().0, head.0 + 1);
                            prop_assert_eq!(b.snapshot_hash(), after);
                            prop_assert_eq!(b.redo_depth(), 0);
                            path.truncate(depth + 1);
                            path.push(after);
                        }
                        Err(_) => {
                            // A rejected Command never changes state.
                            let (head, undo, redo) = (b.head(), b.undo_depth(), b.redo_depth());
                            prop_assert!(b.execute(cmd, &reg).is_err());
                            prop_assert_eq!(b.head(), head);
                            prop_assert_eq!(b.undo_depth(), undo);
                            prop_assert_eq!(b.redo_depth(), redo);
                            prop_assert_eq!(b.snapshot_hash(), before);
                        }
                    }
                }
            }
            check_invariants(b.project(), &reg).map_err(TestCaseError::fail)?;
            prop_assert!(validate(b.project(), &reg).is_ok());
            prop_assert_eq!(path.len(), b.undo_depth() + b.redo_depth() + 1);
        }

        // Undo everything back to the initial hash, then redo to the tip.
        while b.undo_depth() > 0 {
            b.undo(&reg).unwrap();
            prop_assert_eq!(b.snapshot_hash(), path[b.undo_depth()]);
        }
        prop_assert_eq!(b.snapshot_hash(), path[0]);
        while b.redo_depth() > 0 {
            b.redo(&reg).unwrap();
            prop_assert_eq!(b.snapshot_hash(), path[b.undo_depth()]);
        }
        prop_assert_eq!(b.snapshot_hash(), *path.last().unwrap());
    }

    /// Split then undo restores the identical hash; the two halves cover the
    /// original sequence and source ranges exactly; redo re-splits.
    #[test]
    fn split_then_undo_is_identity(
        rate in rates(),
        acts in prop::collection::vec(edit_act(), 1..30),
        clip_sel in any::<u16>(),
        frac in any::<u16>(),
    ) {
        let reg = registry();
        let mut b = Branch::new(new_project(rate), &reg).unwrap();
        let mut ids = Minter::default();
        for a in &acts {
            step(&mut b, a, &reg, &mut ids);
        }
        let split = Act::Split { clip: clip_sel, frac };
        let Some(cmd) = resolve(&split, b.project(), &reg, &mut ids) else { return Ok(()) };
        let Command::SplitClip { clip, at, new_clip_id } = cmd.clone() else { unreachable!() };
        let original = b.project().find_clip(clip).unwrap().1.clone();
        let before = b.snapshot_hash();
        if b.execute(cmd, &reg).is_err() {
            prop_assert_eq!(b.snapshot_hash(), before);
            return Ok(());
        }
        let split_hash = b.snapshot_hash();
        let left = b.project().find_clip(clip).unwrap().1.clone();
        let right = b.project().find_clip(new_clip_id).unwrap().1.clone();
        prop_assert_eq!(left.seq.start, original.seq.start);
        prop_assert_eq!(left.seq.end, at);
        prop_assert_eq!(right.seq.start, at);
        prop_assert_eq!(right.seq.end, original.seq.end);
        if let (ClipContent::Media { source: l, .. }, ClipContent::Media { source: r, .. }) =
            (&left.content, &right.content)
        {
            // Compare offset continuity independently with arbitrary-precision
            // cross products, without invoking either map implementation.
            prop_assert_eq!(l.anchor, r.anchor);
            let lhs = big::big(r.offset.num).mul(&big::big(l.offset.den))
                .mul(&big::big(aero_core::time::FLICKS_PER_SECOND));
            let rhs = big::big(l.offset.num).mul(&big::big(r.offset.den))
                .mul(&big::big(aero_core::time::FLICKS_PER_SECOND))
                .add(&big::big(left.duration().flicks()).mul(&big::big(l.offset.den))
                    .mul(&big::big(r.offset.den)));
            prop_assert_eq!(lhs, rhs);
        }
        b.undo(&reg).unwrap();
        prop_assert_eq!(b.snapshot_hash(), before);
        prop_assert!(!b.project().contains_clip(new_clip_id));
        b.redo(&reg).unwrap();
        prop_assert_eq!(b.snapshot_hash(), split_hash);
    }

    /// Strict accept: a draft is accepted only if main has not moved since its
    /// base revision (even if main moved and came back to the same hash).
    /// Accept is exactly one undo step; undo restores the pre-accept hash.
    #[test]
    fn strict_accept_rejects_stale_and_undo_restores(
        rate in rates(),
        main_prefix in acts(25),
        draft_acts in prop::collection::vec(edit_act(), 0..20),
        main_moves in prop::collection::vec(act(), 0..4),
    ) {
        let reg = registry();
        let mut b = Branch::new(new_project(rate), &reg).unwrap();
        let mut ids = Minter::default();
        for a in &main_prefix {
            step(&mut b, a, &reg, &mut ids);
        }
        let mut draft = b.create_draft(DraftId(1));
        prop_assert_eq!(draft.snapshot_hash(), b.snapshot_hash());
        let main_before_draft = b.snapshot_hash();
        let mut draft_ids = Minter::starting_at(1 << 32);
        for a in &draft_acts {
            if let Some(cmd) = resolve(a, draft.project(), &reg, &mut draft_ids) {
                let _ = draft.execute(cmd, &reg);
            }
            check_invariants(draft.project(), &reg).map_err(TestCaseError::fail)?;
        }
        // Draft edits never touch main.
        prop_assert_eq!(b.snapshot_hash(), main_before_draft);

        let mut moved = false;
        for a in &main_moves {
            moved |= step(&mut b, a, &reg, &mut ids);
        }

        let pre_accept = b.snapshot_hash();
        let (head, undo_depth, redo_depth) = (b.head(), b.undo_depth(), b.redo_depth());
        let result = b.accept(&draft, &reg);
        if moved {
            prop_assert_eq!(result, Err(AcceptError::Stale { base: draft.base_rev(), head }));
        } else if draft.edit_count() == 0 {
            prop_assert_eq!(result, Err(AcceptError::Empty));
        } else {
            prop_assert_eq!(result, Ok(aero_core::history::Rev(head.0 + 1)));
            prop_assert_eq!(b.snapshot_hash(), draft.snapshot_hash());
            prop_assert_eq!(b.undo_depth(), undo_depth + 1);
            prop_assert_eq!(b.redo_depth(), 0);
            check_invariants(b.project(), &reg).map_err(TestCaseError::fail)?;
            b.undo(&reg).unwrap();
            prop_assert_eq!(b.snapshot_hash(), pre_accept);
            prop_assert_eq!(b.undo_depth(), undo_depth);
            b.redo(&reg).unwrap();
            prop_assert_eq!(b.snapshot_hash(), draft.snapshot_hash());
            // After main moved, the same draft can no longer be accepted.
            let again = b.accept(&draft, &reg);
            prop_assert!(matches!(again, Err(AcceptError::Stale { .. })), "expected stale, got {:?}", again);
            return Ok(());
        }
        // Rejected: main is untouched.
        prop_assert_eq!(b.snapshot_hash(), pre_accept);
        prop_assert_eq!(b.head(), head);
        prop_assert_eq!(b.undo_depth(), undo_depth);
        prop_assert_eq!(b.redo_depth(), redo_depth);
    }

    /// Canonical serialization is deterministic and round-trips byte-exactly.
    #[test]
    fn canonical_bytes_round_trip(
        rate in rates(),
        acts in acts(40),
    ) {
        let reg = registry();
        let mut b = Branch::new(new_project(rate), &reg).unwrap();
        let mut ids = Minter::default();
        for a in &acts {
            step(&mut b, a, &reg, &mut ids);
        }
        let bytes = canonical_bytes(b.project());
        let parsed = from_canonical_bytes(&bytes).unwrap();
        prop_assert_eq!(&parsed, b.project());
        prop_assert_eq!(canonical_bytes(&parsed), bytes);
        prop_assert_eq!(snapshot_hash(&parsed), b.snapshot_hash());
    }
}
