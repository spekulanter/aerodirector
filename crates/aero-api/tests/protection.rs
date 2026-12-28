//! B3 protection acceptance: provenance, automatic-edit validation, rules,
//! atomicity, undo and persistence, all through the public session API.
use aero_api::{EditRequest, MediaDescriptor, ProjectSession, Resolution, SessionError};
use aero_core::{
    command::Edge,
    history::Rev,
    ids::{ClipId, MediaId, ProjectId, TrackId},
    model::{SourceRuleKind, V1},
    protection::ProtectionViolation,
    source::ExactTime,
    time::{FLICKS_PER_SECOND, FrameRate, Rational32, SeqRange, SeqTime, SrcTime},
};

fn session() -> ProjectSession {
    let mut s = ProjectSession::new(
        ProjectId(1),
        FrameRate::Fps25,
        Resolution {
            width: 1920,
            height: 1080,
        },
    );
    s.register_media(MediaDescriptor {
        id: MediaId(2),
        original_path: "original.mp4".into(),
        proxy_path: None,
        frame_rate: Rational32::new(25, 1),
        time_base: Rational32::new(1, 25),
        frame_count: 10_000,
        duration: SrcTime::new(10_000, Rational32::new(1, 25)),
        resolution: Resolution {
            width: 1920,
            height: 1080,
        },
        has_audio: false,
        dji_summary: None,
        filmed_on: None,
        srt_path: None,
        role: Default::default(),
    })
    .unwrap();
    s
}
fn sec(n: i128, d: i128) -> ExactTime {
    ExactTime::new(n, d).unwrap()
}
/// Clip `id` using source seconds [a, a+len).
fn append(id: u64, a: i128, len: i128) -> EditRequest {
    EditRequest::Append {
        clip_id: ClipId(id),
        media_id: MediaId(2),
        source_in: sec(a, 1),
        source_out: sec(a + len, 1),
    }
}
fn secs(n: i64) -> SeqTime {
    SeqTime(FLICKS_PER_SECOND * n)
}
fn rng(a: i64, b: i64) -> SeqRange {
    SeqRange::new(secs(a), secs(b))
}
fn prot(s: &ProjectSession, id: u64) -> bool {
    s.timeline_view()
        .unwrap()
        .clips
        .iter()
        .find(|c| c.clip_id == ClipId(id))
        .unwrap_or_else(|| panic!("clip {id} missing"))
        .protected
}
fn rev(s: &ProjectSession) -> Rev {
    s.revision_state().revision
}
fn rule(kind: SourceRuleKind, a: ExactTime, b: ExactTime, enabled: bool) -> EditRequest {
    EditRequest::SetSourceRule {
        kind,
        media_id: MediaId(2),
        source_in: a,
        source_out: b,
        enabled,
    }
}
fn pin(range: SeqRange, pinned: bool) -> EditRequest {
    EditRequest::SetPinnedRange {
        track_id: V1,
        range,
        pinned,
    }
}

/// Manual clip 1 (0-4 s, protected) then generated clips 2 (4-8 s) and 3 (8-12 s).
fn mixed() -> ProjectSession {
    let mut s = session();
    s.apply(Rev(0), append(1, 0, 4)).unwrap();
    s.apply_automatic_batch(Rev(1), vec![append(2, 10, 4), append(3, 20, 4)])
        .unwrap();
    s
}

/// A rejected request must leave revision, hash and undo state untouched.
fn assert_rejected(s: &mut ProjectSession, reqs: Vec<EditRequest>) -> SessionError {
    let (r, h, st) = (rev(s), s.snapshot_hash(), s.revision_state());
    let err = s.apply_automatic_batch(r, reqs).unwrap_err();
    assert_eq!((rev(s), s.snapshot_hash(), s.revision_state()), (r, h, st));
    err
}

#[test]
fn provenance_manual_protected_automatic_not() {
    let s = mixed();
    assert!(prot(&s, 1));
    assert!(!prot(&s, 2) && !prot(&s, 3));
}

#[test]
fn automatic_edits_cannot_touch_protected_clips() {
    let mut s = mixed();
    let cases = vec![
        EditRequest::Trim {
            clip_id: ClipId(1),
            edge: Edge::Out,
            delta: secs(-1),
        },
        EditRequest::Delete { clip_id: ClipId(1) },
        EditRequest::Split {
            clip_id: ClipId(1),
            at: secs(2),
            right_clip_id: ClipId(9),
        },
        EditRequest::Move {
            clip_id: ClipId(1),
            track_id: V1,
            at: secs(8),
        },
        // Reordering clip 3 to the front shifts protected clip 1.
        EditRequest::Reorder {
            clip_id: ClipId(3),
            to_index: 0,
        },
        EditRequest::RippleDelete {
            track_id: V1,
            range: rng(0, 2),
        },
        // Inserting at 0 pushes protected clip 1 right.
        EditRequest::Insert {
            clip_id: ClipId(9),
            media_id: MediaId(2),
            at: SeqTime::ZERO,
            source_in: sec(50, 1),
            source_out: sec(51, 1),
        },
    ];
    for req in cases {
        let err = assert_rejected(&mut s, vec![req.clone()]);
        assert!(
            matches!(
                err,
                SessionError::Protection(ProtectionViolation::ProtectedClipChanged(ClipId(1)))
            ),
            "{req:?} -> {err:?}"
        );
    }
    // Mixed batch: the legal first request is rolled back with the illegal one.
    let err = assert_rejected(
        &mut s,
        vec![
            EditRequest::Delete { clip_id: ClipId(3) },
            EditRequest::Delete { clip_id: ClipId(1) },
        ],
    );
    assert!(matches!(err, SessionError::Protection(_)));
}

#[test]
fn automatic_edits_may_change_unprotected_and_stay_unprotected() {
    let mut s = mixed();
    s.apply_automatic_batch(
        Rev(2),
        vec![
            EditRequest::Trim {
                clip_id: ClipId(3),
                edge: Edge::Out,
                delta: secs(-1),
            },
            EditRequest::Split {
                clip_id: ClipId(2),
                at: secs(6),
                right_clip_id: ClipId(4),
            },
        ],
    )
    .unwrap();
    assert!(!prot(&s, 2) && !prot(&s, 3) && !prot(&s, 4));
    assert!(prot(&s, 1));
}

#[test]
fn manual_edit_of_generated_clip_protects_result_atomically() {
    let mut s = mixed();
    let before_hash = s.snapshot_hash();
    s.apply(
        Rev(2),
        EditRequest::Split {
            clip_id: ClipId(2),
            at: secs(6),
            right_clip_id: ClipId(4),
        },
    )
    .unwrap();
    assert!(prot(&s, 2) && prot(&s, 4));
    assert!(!prot(&s, 3), "untouched neighbour stays generated");
    // One manual action is one undo step, restoring protection exactly.
    s.undo(rev(&s)).unwrap();
    assert!(!prot(&s, 2));
    assert_eq!(s.snapshot_hash(), before_hash);
    s.redo(rev(&s)).unwrap();
    assert!(prot(&s, 2) && prot(&s, 4));
    s.apply(
        rev(&s),
        EditRequest::Trim {
            clip_id: ClipId(3),
            edge: Edge::Out,
            delta: secs(-1),
        },
    )
    .unwrap();
    assert!(prot(&s, 3));
}

#[test]
fn manual_edit_of_protected_clip_is_allowed_and_split_inherits() {
    let mut s = mixed();
    s.apply(
        Rev(2),
        EditRequest::Split {
            clip_id: ClipId(1),
            at: secs(2),
            right_clip_id: ClipId(5),
        },
    )
    .unwrap();
    assert!(prot(&s, 1) && prot(&s, 5));
    s.apply(rev(&s), EditRequest::Delete { clip_id: ClipId(1) })
        .unwrap();
}

#[test]
fn explicit_protection_toggle_is_undoable_and_revision_checked() {
    let mut s = mixed();
    let set = |p| EditRequest::SetProtected {
        clip_id: ClipId(2),
        protected: p,
    };
    assert!(matches!(
        s.apply(Rev(0), set(true)),
        Err(SessionError::StaleRevision { .. })
    ));
    s.apply(Rev(2), set(true)).unwrap();
    assert!(prot(&s, 2));
    s.undo(rev(&s)).unwrap();
    assert!(!prot(&s, 2));
    s.redo(rev(&s)).unwrap();
    assert!(prot(&s, 2));
    // Unprotecting a protected clip is an intentional, allowed change...
    s.apply(rev(&s), set(false)).unwrap();
    assert!(!prot(&s, 2));
    // ...but a no-op is rejected without consuming a revision.
    let r = rev(&s);
    assert!(s.apply(r, set(false)).is_err());
    assert_eq!(rev(&s), r);
}

#[test]
fn automatic_path_cannot_change_rules_or_protection() {
    let mut s = mixed();
    for req in [
        EditRequest::SetProtected {
            clip_id: ClipId(1),
            protected: false,
        },
        pin(rng(0, 4), false),
        rule(SourceRuleKind::NeverUse, sec(0, 1), sec(1, 1), false),
    ] {
        assert!(matches!(
            assert_rejected(&mut s, vec![req]),
            SessionError::ManualOnly
        ));
    }
}

#[test]
fn pinned_range_preserved_against_automatic_edits() {
    let mut s = mixed();
    // Pin generated clip 2 exactly, plus the empty tail after clip 3.
    s.apply(Rev(2), pin(rng(4, 8), true)).unwrap();
    s.apply(rev(&s), pin(rng(12, 20), true)).unwrap();
    for req in [
        EditRequest::Trim {
            clip_id: ClipId(2),
            edge: Edge::Out,
            delta: secs(-1),
        },
        EditRequest::Delete { clip_id: ClipId(2) },
        append(9, 40, 2), // lands in the pinned empty tail
    ] {
        let err = assert_rejected(&mut s, vec![req.clone()]);
        assert!(
            matches!(
                err,
                SessionError::Protection(ProtectionViolation::PinnedRangeChanged(..))
            ),
            "{req:?} -> {err:?}"
        );
    }
    // Deleting clip 3 (outside both pins, nothing after it) is fine.
    s.apply_automatic_batch(rev(&s), vec![EditRequest::Delete { clip_id: ClipId(3) }])
        .unwrap();
    // Manual edits ignore pins, and unpinning works.
    s.apply(
        rev(&s),
        EditRequest::Trim {
            clip_id: ClipId(2),
            edge: Edge::Out,
            delta: secs(-1),
        },
    )
    .unwrap();
    s.apply(rev(&s), pin(rng(4, 8), false)).unwrap();
}

#[test]
fn never_use_source_enforced_exactly_for_automatic_edits_only() {
    let mut s = mixed();
    // Never use source [100 s, 100 1/3 s).
    s.apply(
        Rev(2),
        rule(SourceRuleKind::NeverUse, sec(100, 1), sec(301, 3), true),
    )
    .unwrap();
    for (a, len) in [(99, 2), (100, 1)] {
        let e = assert_rejected(&mut s, vec![append(20, a, len)]);
        assert!(matches!(
            e,
            SessionError::Protection(ProtectionViolation::NeverUseSource { .. })
        ));
    }
    // Half-open intervals that merely touch do not overlap.
    s.apply_automatic_batch(rev(&s), vec![append(20, 99, 1)])
        .unwrap();
    s.apply_automatic_batch(
        rev(&s),
        vec![EditRequest::Append {
            clip_id: ClipId(21),
            media_id: MediaId(2),
            source_in: sec(301, 3),
            source_out: sec(304, 3),
        }],
    )
    .unwrap();
    // A human may still place that source.
    s.apply(rev(&s), append(22, 100, 1)).unwrap();
    assert!(prot(&s, 22));
}

#[test]
fn invalid_rules_and_pins_are_rejected_atomically() {
    let mut s = mixed();
    let unknown_media = EditRequest::SetSourceRule {
        kind: SourceRuleKind::Prefer,
        media_id: MediaId(9),
        source_in: sec(0, 1),
        source_out: sec(1, 1),
        enabled: true,
    };
    let bad = [
        unknown_media,
        rule(SourceRuleKind::Prefer, sec(1, 1), sec(1, 1), true), // empty
        rule(SourceRuleKind::Prefer, sec(2, 1), sec(1, 1), true), // reversed
        pin(SeqRange::new(secs(3), secs(3)), true),               // empty
        pin(SeqRange::new(SeqTime(1), secs(3)), true),            // off-grid
        EditRequest::SetPinnedRange {
            track_id: TrackId(999),
            range: rng(0, 1),
            pinned: true,
        }, // unknown track
    ];
    for req in bad {
        let (r, h) = (rev(&s), s.snapshot_hash());
        assert!(s.apply(r, req.clone()).is_err(), "{req:?}");
        assert_eq!((rev(&s), s.snapshot_hash()), (r, h));
    }
}

#[test]
fn rule_set_is_canonical_regardless_of_toggle_order() {
    let r = |a: i128| rule(SourceRuleKind::NeverUse, sec(a, 1), sec(a + 1, 1), true);
    let mut x = session();
    let mut y = session();
    for a in [5, 1, 3] {
        x.apply(rev(&x), r(a)).unwrap();
    }
    for a in [3, 5, 1] {
        y.apply(rev(&y), r(a)).unwrap();
    }
    assert_eq!(x.snapshot_hash(), y.snapshot_hash());
    // A duplicate add is rejected, not silently stored twice.
    assert!(x.apply(rev(&x), r(1)).is_err());
}

#[test]
fn protection_state_changes_the_snapshot_hash() {
    let a = mixed();
    let mut b = mixed();
    b.apply(
        Rev(2),
        EditRequest::SetProtected {
            clip_id: ClipId(2),
            protected: true,
        },
    )
    .unwrap();
    assert_ne!(a.snapshot_hash(), b.snapshot_hash());
}

fn tmp(name: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("aero-b3-{}-{name}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    d.join("project.json")
}

#[test]
fn save_open_preserves_protection_pins_and_rules() {
    let mut s = mixed();
    s.apply(Rev(2), pin(rng(4, 8), true)).unwrap();
    s.apply(
        rev(&s),
        rule(SourceRuleKind::NeverUse, sec(100, 1), sec(101, 1), true),
    )
    .unwrap();
    let path = tmp("roundtrip");
    s.save(&path).unwrap();
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(text.contains("\"format_version\":3"));
    assert!(text.contains("\"protected\":false"));
    let mut o = ProjectSession::open(&path).unwrap();
    assert_eq!(o.snapshot_hash(), s.snapshot_hash());
    assert_eq!(o.timeline_view().unwrap(), s.timeline_view().unwrap());
    // Reopened rules still enforce.
    let r = rev(&o);
    assert!(matches!(
        o.apply_automatic_batch(r, vec![append(30, 100, 1)]),
        Err(SessionError::Protection(
            ProtectionViolation::NeverUseSource { .. }
        ))
    ));
    assert!(matches!(
        o.apply_automatic_batch(r, vec![EditRequest::Delete { clip_id: ClipId(2) }]),
        Err(SessionError::Protection(
            ProtectionViolation::PinnedRangeChanged(..)
        ))
    ));
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn legacy_v1_file_opens_all_protected_and_resaves_as_v3() {
    let s = mixed();
    let path = tmp("legacy");
    s.save(&path).unwrap();
    let mut v: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    v["format_version"] = 1.into();
    // Legacy files never carried the field.
    for t in v["core"]["tracks"].as_array_mut().unwrap() {
        for c in t["clips"].as_object_mut().unwrap().values_mut() {
            c.as_object_mut().unwrap().remove("protected");
        }
    }
    std::fs::write(&path, serde_json::to_vec(&v).unwrap()).unwrap();
    let o = ProjectSession::open(&path).unwrap();
    assert!(prot(&o, 1) && prot(&o, 2) && prot(&o, 3));
    assert!(o.timeline_view().unwrap().pinned_ranges.is_empty());
    o.save(&path).unwrap();
    assert!(
        std::fs::read_to_string(&path)
            .unwrap()
            .contains("\"format_version\":3")
    );
    // A v1 file carrying protection fields is malformed.
    v["core"]["pinned_ranges"] = serde_json::json!([]);
    std::fs::write(&path, serde_json::to_vec(&v).unwrap()).unwrap();
    assert!(matches!(
        ProjectSession::open(&path),
        Err(SessionError::InvalidProject(_))
    ));
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn open_rejects_malformed_ranges_and_unsupported_versions() {
    let mut s = session();
    s.apply(
        Rev(0),
        rule(SourceRuleKind::Prefer, sec(1, 1), sec(2, 1), true),
    )
    .unwrap();
    let path = tmp("malformed");
    s.save(&path).unwrap();
    let good: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    let mut reversed = good.clone();
    let r = &mut reversed["core"]["source_rules"][0];
    let (a, b) = (r["start"].clone(), r["end"].clone());
    r["start"] = b;
    r["end"] = a;
    let mut empty_pin = good.clone();
    empty_pin["core"]["pinned_ranges"] = serde_json::json!(
        [{"track": serde_json::to_value(V1).unwrap(), "seq": {"start": 5, "end": 5}}]
    );
    let mut v0 = good.clone();
    v0["format_version"] = 0.into();
    let mut v4 = good;
    v4["format_version"] = 4.into();
    for bad in [reversed, empty_pin, v0, v4] {
        std::fs::write(&path, serde_json::to_vec(&bad).unwrap()).unwrap();
        assert!(ProjectSession::open(&path).is_err());
    }
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

/// `fixtures/project_v1_original.json` was written by the *unmodified* base
/// (81efe22) `ProjectSession::save`, not hand-edited: two appends and a split.
#[test]
fn original_v1_project_file_loads_unchanged_and_resaves_as_v3_with_same_state_bytes() {
    let original = include_str!("fixtures/project_v1_original.json");
    assert!(original.starts_with("{\"format_version\":1,"));
    for new_field in ["protected", "pinned_ranges", "source_rules"] {
        assert!(!original.contains(new_field));
    }
    let path = tmp("original-v1");
    std::fs::write(&path, original).unwrap();
    let s = ProjectSession::open(&path).unwrap();
    let view = s.timeline_view().unwrap();
    assert_eq!(view.clips.len(), 3);
    assert!(view.clips.iter().all(|c| c.protected));
    assert!(view.pinned_ranges.is_empty() && view.source_rules.is_empty());
    s.save(&path).unwrap();
    // Defaults are omitted, so only the version number differs byte-for-byte.
    let resaved = std::fs::read_to_string(&path).unwrap();
    assert_eq!(
        resaved,
        original.replacen("\"format_version\":1", "\"format_version\":3", 1)
    );
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}
