//! Core protection invariants: serialization defaults, canonical rules,
//! validation, replay determinism and the automatic-result check.
mod common;

use aero_core::command::Command;
use aero_core::history::Branch;
use aero_core::ids::{ClipId, MediaId, TrackId};
use aero_core::model::{
    ClipContent, PinnedRange, SourceRule, SourceRuleKind, V1, ValidationError, validate,
};
use aero_core::protection::{ProtectionViolation, check_automatic_result};
use aero_core::snapshot::{canonical_bytes, snapshot_hash};
use aero_core::source::{ExactTime, SourceMap};
use aero_core::time::{FrameRate, SeqRange, SeqTime, SrcTime};

fn frames(rate: FrameRate, n: i64) -> SeqTime {
    SeqTime(rate.frame_flicks() * n)
}

fn add(id: u64, at: i64, protected: bool) -> Command {
    let rate = FrameRate::Fps25;
    let tb = common::registry().get(MediaId(3)).unwrap().time_base;
    Command::AddClip {
        track: V1,
        clip_id: ClipId(id),
        content: ClipContent::Media {
            media: MediaId(3),
            source: SourceMap::new(SrcTime::new(0, tb)),
        },
        start: frames(rate, at),
        duration: frames(rate, 25),
        protected,
    }
}

fn branch() -> (Branch, aero_core::model::MediaRegistry) {
    let reg = common::registry();
    (
        Branch::new(common::new_project(FrameRate::Fps25), &reg).unwrap(),
        reg,
    )
}

fn ex(n: i128, d: i128) -> ExactTime {
    ExactTime::new(n, d).unwrap()
}

#[test]
fn defaults_are_omitted_but_nondefault_state_is_distinct() {
    let (mut b, reg) = branch();
    b.execute(add(1, 0, true), &reg).unwrap();
    let text = String::from_utf8(canonical_bytes(b.project())).unwrap();
    assert!(
        !text.contains("protected") && !text.contains("pinned") && !text.contains("source_rules")
    );
    let hash_protected = snapshot_hash(b.project());

    let (mut g, reg) = branch();
    g.execute(add(1, 0, false), &reg).unwrap();
    let text = String::from_utf8(canonical_bytes(g.project())).unwrap();
    assert!(text.contains("\"protected\":false"));
    assert_ne!(snapshot_hash(g.project()), hash_protected);

    // Legacy bytes (no new fields) parse as all-protected and re-serialize identically.
    let legacy = canonical_bytes(b.project());
    let parsed = aero_core::snapshot::from_canonical_bytes(&legacy).unwrap();
    assert!(parsed.find_clip(ClipId(1)).unwrap().1.protected);
    assert_eq!(canonical_bytes(&parsed), legacy);
}

#[test]
fn pins_and_rules_are_canonical_validated_and_undoable() {
    let (mut b, reg) = branch();
    let rate = FrameRate::Fps25;
    let pin = |a, e| PinnedRange {
        track: V1,
        seq: SeqRange::new(frames(rate, a), frames(rate, e)),
    };
    let rule = |a: i128| SourceRule {
        kind: SourceRuleKind::NeverUse,
        media: MediaId(3),
        start: ex(a, 3),
        end: ex(a + 1, 3),
    };
    let h0 = b.snapshot_hash();
    for p in [pin(50, 60), pin(10, 20)] {
        b.execute(
            Command::TogglePinnedRange {
                pinned: p,
                add: true,
            },
            &reg,
        )
        .unwrap();
    }
    for a in [7, 1] {
        b.execute(
            Command::ToggleSourceRule {
                rule: rule(a),
                add: true,
            },
            &reg,
        )
        .unwrap();
    }
    assert_eq!(b.project().pinned_ranges[0], pin(10, 20));
    assert_eq!(b.project().source_rules[0], rule(1));
    assert!(
        b.execute(
            Command::ToggleSourceRule {
                rule: rule(1),
                add: true
            },
            &reg
        )
        .is_err()
    );
    for _ in 0..4 {
        b.undo(&reg).unwrap();
    }
    assert_eq!(b.snapshot_hash(), h0);
    // Non-canonical or malformed stored state fails validation.
    let mut p = b.project().clone();
    p.pinned_ranges = vec![pin(50, 60), pin(10, 20)];
    assert_eq!(
        validate(&p, &reg),
        Err(ValidationError::NonCanonicalRules("pinned_ranges"))
    );
    p.pinned_ranges = vec![pin(5, 5)];
    assert!(matches!(
        validate(&p, &reg),
        Err(ValidationError::InvalidPinnedRange { .. })
    ));
    p.pinned_ranges = vec![PinnedRange {
        track: TrackId(999),
        seq: pin(1, 2).seq,
    }];
    assert!(matches!(
        validate(&p, &reg),
        Err(ValidationError::InvalidPinnedRange { .. })
    ));
    p.pinned_ranges.clear();
    p.source_rules = vec![SourceRule {
        start: ex(2, 1),
        end: ex(1, 1),
        ..rule(0)
    }];
    assert!(matches!(
        validate(&p, &reg),
        Err(ValidationError::InvalidSourceRule { .. })
    ));
}

#[test]
fn provenance_survives_history_export_restore_replay() {
    let (mut b, reg) = branch();
    b.execute(add(1, 0, false), &reg).unwrap();
    b.execute(add(2, 25, true), &reg).unwrap();
    b.execute(
        Command::ToggleProtection {
            clip: ClipId(1),
            protected: true,
        },
        &reg,
    )
    .unwrap();
    let restored = Branch::restore(b.export_state(), &reg).unwrap();
    assert_eq!(restored.snapshot_hash(), b.snapshot_hash());
    let json = serde_json::to_string(&b.export_state()).unwrap();
    let back: aero_core::history::BranchState = serde_json::from_str(&json).unwrap();
    assert_eq!(
        Branch::restore(back, &reg).unwrap().snapshot_hash(),
        b.snapshot_hash()
    );
}

#[test]
fn automatic_result_check_compares_complete_candidate() {
    let (mut b, reg) = branch();
    b.execute(add(1, 0, true), &reg).unwrap();
    b.execute(add(2, 25, false), &reg).unwrap();
    let base = b.project().clone();
    // Identity and unprotected edits pass.
    check_automatic_result(&base, &base, &[]).unwrap();
    let mut gen_edit = b.clone();
    gen_edit
        .execute(Command::RemoveClip { clip: ClipId(2) }, &reg)
        .unwrap();
    check_automatic_result(&base, gen_edit.project(), &[]).unwrap();
    // Removing, or flipping, a protected clip does not.
    let mut del = b.clone();
    del.execute(Command::RemoveClip { clip: ClipId(1) }, &reg)
        .unwrap();
    assert_eq!(
        check_automatic_result(&base, del.project(), &[]),
        Err(ProtectionViolation::ProtectedClipChanged(ClipId(1)))
    );
    let mut flip = b.clone();
    flip.execute(
        Command::ToggleProtection {
            clip: ClipId(1),
            protected: false,
        },
        &reg,
    )
    .unwrap();
    assert!(check_automatic_result(&base, flip.project(), &[]).is_err());
}

#[test]
fn a_closing_is_pushed_along_by_a_film_that_gets_shorter() {
    let (mut b, reg) = branch();
    b.execute(add(1, 0, false), &reg).unwrap();
    b.execute(add(2, 25, true), &reg).unwrap();
    let base = b.project().clone();
    b.execute(Command::RemoveClip { clip: ClipId(1) }, &reg)
        .unwrap();
    assert_ne!(
        b.project().find_clip(ClipId(2)).unwrap().1.seq,
        base.find_clip(ClipId(2)).unwrap().1.seq
    );
    assert_eq!(
        check_automatic_result(&base, b.project(), &[]),
        Err(ProtectionViolation::ProtectedClipChanged(ClipId(2)))
    );
    check_automatic_result(&base, b.project(), &[MediaId(3)]).unwrap();
    // It still cannot be taken away.
    b.execute(Command::RemoveClip { clip: ClipId(2) }, &reg)
        .unwrap();
    assert!(check_automatic_result(&base, b.project(), &[MediaId(3)]).is_err());
}

#[test]
fn reversed_and_hostile_inputs_are_rejected_atomically() {
    let (mut b, reg) = branch();
    b.execute(add(1, 0, true), &reg).unwrap();
    let rate = FrameRate::Fps25;
    let (h, depth) = (b.snapshot_hash(), b.undo_depth());
    // SeqRange::is_empty is `end <= start`, so a reversed pin is empty too.
    let reversed = PinnedRange {
        track: V1,
        seq: SeqRange::new(frames(rate, 10), frames(rate, 5)),
    };
    assert!(reversed.seq.is_empty());
    assert!(
        b.execute(
            Command::TogglePinnedRange {
                pinned: reversed.clone(),
                add: true
            },
            &reg
        )
        .is_err()
    );
    let mut p = b.project().clone();
    p.pinned_ranges = vec![reversed];
    assert!(matches!(
        validate(&p, &reg),
        Err(ValidationError::InvalidPinnedRange { .. })
    ));
    // Out-of-bounds and extreme pins fail validation without overflow.
    for seq in [
        SeqRange::new(SeqTime(i64::MIN), SeqTime(i64::MAX)),
        SeqRange::new(SeqTime(0), SeqTime(i64::MAX)),
        SeqRange::new(SeqTime(-25), frames(rate, 5)),
    ] {
        assert!(
            b.execute(
                Command::TogglePinnedRange {
                    pinned: PinnedRange { track: V1, seq },
                    add: true
                },
                &reg
            )
            .is_err()
        );
    }
    // Hostile exact times (zero/negative denominator, unreduced, reversed) are
    // validated before they can reach the sort comparator; no panic.
    let hostile = [
        (ExactTime { num: 1, den: 0 }, ExactTime { num: 2, den: 1 }),
        (ExactTime { num: 1, den: -3 }, ExactTime { num: 2, den: 1 }),
        (ExactTime { num: 2, den: 4 }, ExactTime { num: 2, den: 1 }),
        (ExactTime { num: 3, den: 1 }, ExactTime { num: 3, den: 1 }),
        (ExactTime { num: 4, den: 1 }, ExactTime { num: 3, den: 1 }),
    ];
    for (start, end) in hostile {
        for kind in [SourceRuleKind::NeverUse, SourceRuleKind::Prefer] {
            let rule = SourceRule {
                kind,
                media: MediaId(3),
                start,
                end,
            };
            assert!(
                b.execute(Command::ToggleSourceRule { rule, add: true }, &reg)
                    .is_err()
            );
        }
    }
    assert_eq!((b.snapshot_hash(), b.undo_depth()), (h, depth));
    // Extreme but valid rationals compare without overflow or panic.
    let extreme = SourceRule {
        kind: SourceRuleKind::Prefer,
        media: MediaId(3),
        start: ExactTime {
            num: i128::MAX - 1,
            den: i128::MAX,
        },
        end: ExactTime {
            num: i128::MAX,
            den: 1,
        },
    };
    b.execute(
        Command::ToggleSourceRule {
            rule: extreme.clone(),
            add: true,
        },
        &reg,
    )
    .unwrap();
    b.execute(
        Command::ToggleSourceRule {
            rule: extreme,
            add: false,
        },
        &reg,
    )
    .unwrap();
    // A rule with a negative start is well formed: it simply matches nothing
    // inside the media's available range. Accepted, and removable.
    let neg = SourceRule {
        kind: SourceRuleKind::NeverUse,
        media: MediaId(3),
        start: ex(-5, 1),
        end: ex(-1, 1),
    };
    b.execute(
        Command::ToggleSourceRule {
            rule: neg.clone(),
            add: true,
        },
        &reg,
    )
    .unwrap();
    b.execute(
        Command::ToggleSourceRule {
            rule: neg,
            add: false,
        },
        &reg,
    )
    .unwrap();
    assert_eq!(b.snapshot_hash(), h);
}

#[test]
fn pin_and_rule_ops_survive_history_export_restore_and_json() {
    let (mut b, reg) = branch();
    let rate = FrameRate::Fps25;
    b.execute(add(1, 0, false), &reg).unwrap();
    b.execute(
        Command::TogglePinnedRange {
            pinned: PinnedRange {
                track: V1,
                seq: SeqRange::new(frames(rate, 25), frames(rate, 50)),
            },
            add: true,
        },
        &reg,
    )
    .unwrap();
    let rule = SourceRule {
        kind: SourceRuleKind::NeverUse,
        media: MediaId(3),
        start: ex(1, 3),
        end: ex(2, 3),
    };
    b.execute(
        Command::ToggleSourceRule {
            rule: rule.clone(),
            add: true,
        },
        &reg,
    )
    .unwrap();
    b.execute(
        Command::ToggleProtection {
            clip: ClipId(1),
            protected: true,
        },
        &reg,
    )
    .unwrap();
    let hash = b.snapshot_hash();
    let json = serde_json::to_string(&b.export_state()).unwrap();
    assert!(json.contains("update_pinned_ranges") && json.contains("update_source_rules"));
    let mut r = Branch::restore(serde_json::from_str(&json).unwrap(), &reg).unwrap();
    assert_eq!(r.snapshot_hash(), hash);
    assert_eq!(r.export_state(), b.export_state());
    // Restored history still undoes every new op kind, then redoes them.
    for _ in 0..3 {
        r.undo(&reg).unwrap();
    }
    assert!(r.project().pinned_ranges.is_empty() && r.project().source_rules.is_empty());
    assert!(!r.project().find_clip(ClipId(1)).unwrap().1.protected);
    for _ in 0..3 {
        r.redo(&reg).unwrap();
    }
    assert_eq!(r.snapshot_hash(), hash);
    assert_eq!(r.project().source_rules, vec![rule]);
}
