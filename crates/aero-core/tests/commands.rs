//! Example-based tests of each Command's semantics and typed errors.

mod common;

use aero_core::command::{Command, CommandError, Edge, compile};
use aero_core::history::{AcceptError, Branch, Rev};
use aero_core::ids::{ClipId, DraftId, MediaId};
use aero_core::model::{A1, ClipContent, MediaRegistry, T1, V1, V2, ValidationError};
use aero_core::snapshot::canonical_bytes;
use aero_core::time::{FrameRate, Rational32, SeqRange, SeqTime, SrcTime};
use common::*;
use proptest::strategy::{Strategy, ValueTree};
use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};

const RATE: FrameRate = FrameRate::Fps29_97;
const F: i64 = RATE.frame_flicks();

fn fr(n: i64) -> SeqTime {
    SeqTime(n * F)
}

/// Media 1 (1/90000): one 29.97 frame = 3003 ticks.
fn src(ticks: i64) -> ClipContent {
    ClipContent::Media {
        media: MediaId(1),
        source: aero_core::source::SourceMap::new(SrcTime::new(ticks, Rational32::new(1, 90_000))),
    }
}

fn add(
    track: aero_core::ids::TrackId,
    id: u64,
    start: i64,
    frames: i64,
    src_ticks: i64,
) -> Command {
    Command::AddClip {
        track,
        clip_id: ClipId(id),
        content: src(src_ticks),
        start: fr(start),
        duration: fr(frames),
        protected: true,
    }
}

/// V1 = [c1: 0..10) [c2: 10..30) [c3: 30..35)
fn setup() -> (Branch, MediaRegistry) {
    let reg = registry();
    let mut b = Branch::new(new_project(RATE), &reg).unwrap();
    b.execute(add(V1, 1, 0, 10, 0), &reg).unwrap();
    b.execute(add(V1, 2, 10, 20, 3003 * 100), &reg).unwrap();
    b.execute(add(V1, 3, 30, 5, 3003 * 200), &reg).unwrap();
    (b, reg)
}

fn range_of(b: &Branch, id: u64) -> (i64, i64) {
    let c = b.project().find_clip(ClipId(id)).unwrap().1;
    (c.seq.start.flicks() / F, c.seq.end.flicks() / F)
}

fn src_of(b: &Branch, id: u64) -> i64 {
    match &b.project().find_clip(ClipId(id)).unwrap().1.content {
        ClipContent::Media { source, .. } => {
            let t = source.mapped_time(SeqTime::ZERO).unwrap();
            let ticks = t.num * i128::from(source.anchor.time_base.den)
                / (t.den * i128::from(source.anchor.time_base.num));
            i64::try_from(ticks).unwrap()
        }
        ClipContent::Title { .. } => panic!("title"),
    }
}

#[test]
fn magnetic_insert_pushes_later_items() {
    let (mut b, reg) = setup();
    b.execute(add(V1, 4, 10, 3, 0), &reg).unwrap();
    assert_eq!(range_of(&b, 4), (10, 13));
    assert_eq!(range_of(&b, 2), (13, 33));
    assert_eq!(range_of(&b, 3), (33, 38));
    let err = b.execute(add(V1, 5, 11, 3, 0), &reg).unwrap_err();
    assert_eq!(
        err,
        CommandError::NotOnBoundary {
            track: V1,
            at: fr(11)
        }
    );
}

#[test]
fn magnetic_remove_closes_gap() {
    let (mut b, reg) = setup();
    b.execute(Command::RemoveClip { clip: ClipId(2) }, &reg)
        .unwrap();
    assert_eq!(range_of(&b, 3), (10, 15));
}

#[test]
fn trim_in_on_v1_ripples_and_moves_source() {
    let (mut b, reg) = setup();
    b.execute(
        Command::TrimClip {
            clip: ClipId(2),
            edge: Edge::In,
            delta: fr(4),
        },
        &reg,
    )
    .unwrap();
    assert_eq!(range_of(&b, 2), (10, 26));
    assert_eq!(src_of(&b, 2), 3003 * 104);
    assert_eq!(range_of(&b, 3), (26, 31));
    b.execute(
        Command::TrimClip {
            clip: ClipId(2),
            edge: Edge::Out,
            delta: fr(2),
        },
        &reg,
    )
    .unwrap();
    assert_eq!(range_of(&b, 2), (10, 28));
    assert_eq!(range_of(&b, 3), (28, 33));
}

#[test]
fn trim_past_media_start_is_rejected() {
    let (mut b, reg) = setup();
    let err = b
        .execute(
            Command::TrimClip {
                clip: ClipId(1),
                edge: Edge::In,
                delta: fr(-1),
            },
            &reg,
        )
        .unwrap_err();
    assert_eq!(
        err,
        CommandError::Invalid(ValidationError::SourceOutOfMediaRange { clip: ClipId(1) })
    );
    let err = b
        .execute(
            Command::TrimClip {
                clip: ClipId(3),
                edge: Edge::In,
                delta: fr(5),
            },
            &reg,
        )
        .unwrap_err();
    assert_eq!(
        err,
        CommandError::Invalid(ValidationError::EmptyClip { clip: ClipId(3) })
    );
}

#[test]
fn source_past_media_end_is_rejected() {
    let reg = registry();
    let mut b = Branch::new(new_project(RATE), &reg).unwrap();
    // Media 7 is 2 s long at 1/90000 starting at tick 9e11.
    let content = ClipContent::Media {
        media: MediaId(7),
        source: aero_core::source::SourceMap::new(SrcTime::new(
            900_000_000_000,
            Rational32::new(1, 90_000),
        )),
    };
    let mut cmd = Command::AddClip {
        track: V2,
        clip_id: ClipId(1),
        content,
        start: fr(0),
        duration: fr(60),
        protected: true,
    };
    // 60 frames at 29.97 = 2.002 s > 2 s
    assert_eq!(
        b.execute(cmd.clone(), &reg).unwrap_err(),
        CommandError::Invalid(ValidationError::SourceOutOfMediaRange { clip: ClipId(1) })
    );
    if let Command::AddClip { duration, .. } = &mut cmd {
        *duration = fr(59);
    }
    b.execute(cmd, &reg).unwrap();
}

#[test]
fn fractional_source_offsets_preserve_phase() {
    let reg = registry();
    for rate in [FrameRate::Fps29_97, FrameRate::Fps59_94] {
        let mut b = Branch::new(new_project(rate), &reg).unwrap();
        b.execute(
            Command::AddClip {
                track: V2,
                clip_id: ClipId(1),
                content: ClipContent::Media {
                    media: MediaId(4),
                    source: aero_core::source::SourceMap::new(SrcTime::new(
                        5,
                        Rational32::new(1, 1000),
                    )),
                },
                start: SeqTime::ZERO,
                duration: rate.frame_to_seq(60).unwrap(),
                protected: true,
            },
            &reg,
        )
        .unwrap();
        b.execute(
            Command::TrimClip {
                clip: ClipId(1),
                edge: Edge::In,
                delta: rate.frame_to_seq(1).unwrap(),
            },
            &reg,
        )
        .unwrap();
        b.execute(
            Command::SplitClip {
                clip: ClipId(1),
                at: rate.frame_to_seq(15).unwrap(),
                new_clip_id: ClipId(2),
            },
            &reg,
        )
        .unwrap();
        let ClipContent::Media { source, .. } = b.project().find_clip(ClipId(2)).unwrap().1.content
        else {
            panic!()
        };
        assert_eq!(source.anchor.ticks, 5);
        assert_eq!(
            source.offset,
            aero_core::source::ExactTime::from_seq(rate.frame_to_seq(15).unwrap())
        );
    }
}

#[test]
fn free_track_rejects_overlap_and_misalignment() {
    let reg = registry();
    let mut b = Branch::new(new_project(RATE), &reg).unwrap();
    b.execute(add(V2, 1, 0, 10, 0), &reg).unwrap();
    let err = b.execute(add(V2, 2, 9, 10, 0), &reg).unwrap_err();
    assert_eq!(
        err,
        CommandError::Invalid(ValidationError::Overlap {
            track: V2,
            a: ClipId(1),
            b: ClipId(2)
        })
    );
    b.execute(add(V2, 2, 10, 10, 0), &reg).unwrap(); // touching is fine
    let mut cmd = add(V2, 3, 40, 10, 0);
    if let Command::AddClip { start, .. } = &mut cmd {
        *start = SeqTime(start.flicks() + 1);
    }
    assert!(matches!(
        b.execute(cmd, &reg).unwrap_err(),
        CommandError::Invalid(ValidationError::Misaligned { .. })
    ));
}

#[test]
fn track_kind_compatibility() {
    let reg = registry();
    let mut b = Branch::new(new_project(RATE), &reg).unwrap();
    let title = ClipContent::Title {
        text: "Hello".into(),
        style: Default::default(),
    };
    let err = b
        .execute(
            Command::AddClip {
                track: V2,
                clip_id: ClipId(1),
                content: title.clone(),
                start: fr(0),
                duration: fr(5),
                protected: true,
            },
            &reg,
        )
        .unwrap_err();
    assert_eq!(
        err,
        CommandError::Invalid(ValidationError::IncompatibleTrack {
            clip: ClipId(1),
            track: V2
        })
    );
    b.execute(
        Command::AddClip {
            track: T1,
            clip_id: ClipId(1),
            content: title,
            start: fr(0),
            duration: fr(5),
            protected: true,
        },
        &reg,
    )
    .unwrap();
    // Media 2 has no audio.
    let content = ClipContent::Media {
        media: MediaId(2),
        source: aero_core::source::SourceMap::new(SrcTime::new(
            100_100,
            Rational32::new(1, 30_000),
        )),
    };
    let err = b
        .execute(
            Command::AddClip {
                track: A1,
                clip_id: ClipId(2),
                content,
                start: fr(0),
                duration: SeqTime(14_700 * 480),
                protected: true,
            },
            &reg,
        )
        .unwrap_err();
    assert_eq!(
        err,
        CommandError::Invalid(ValidationError::IncompatibleTrack {
            clip: ClipId(2),
            track: A1
        })
    );
    let err = b.execute(add(V2, 1, 20, 5, 0), &reg).unwrap_err();
    assert_eq!(err, CommandError::ClipIdInUse(ClipId(1)));
}

#[test]
fn audio_items_use_the_48k_sample_grid() {
    let reg = registry();
    let mut b = Branch::new(new_project(RATE), &reg).unwrap();
    let content = ClipContent::Media {
        media: MediaId(5),
        source: aero_core::source::SourceMap::new(SrcTime::new(0, Rational32::new(1, 48_000))),
    };
    // 1601 samples: not a frame multiple at 29.97, but sample-aligned.
    b.execute(
        Command::AddClip {
            track: A1,
            clip_id: ClipId(1),
            content: content.clone(),
            start: SeqTime(14_700 * 7),
            duration: SeqTime(14_700 * 1601),
            protected: true,
        },
        &reg,
    )
    .unwrap();
    let err = b
        .execute(
            Command::AddClip {
                track: A1,
                clip_id: ClipId(2),
                content,
                start: SeqTime(10_000_000_000),
                duration: SeqTime(14_700 * 3 + 1),
                protected: true,
            },
            &reg,
        )
        .unwrap_err();
    assert!(matches!(
        err,
        CommandError::Invalid(ValidationError::Misaligned { .. })
    ));
}

#[test]
fn split_shares_source_exactly() {
    let (mut b, reg) = setup();
    b.execute(
        Command::SplitClip {
            clip: ClipId(2),
            at: fr(17),
            new_clip_id: ClipId(9),
        },
        &reg,
    )
    .unwrap();
    assert_eq!(range_of(&b, 2), (10, 17));
    assert_eq!(range_of(&b, 9), (17, 30));
    assert_eq!(src_of(&b, 9), 3003 * 107);
    for at in [fr(10), fr(30), fr(40)] {
        let err = b
            .execute(
                Command::SplitClip {
                    clip: ClipId(1),
                    at,
                    new_clip_id: ClipId(10),
                },
                &reg,
            )
            .unwrap_err();
        assert!(matches!(err, CommandError::SplitOutsideClip { .. }));
    }
}

#[test]
fn ripple_delete_trims_crossing_items_and_closes_gap() {
    let (mut b, reg) = setup();
    // delete [5, 12): c1 keeps 0..5, c2 loses its first 2 frames
    b.execute(
        Command::RippleDelete {
            track: V1,
            range: SeqRange::new(fr(5), fr(12)),
        },
        &reg,
    )
    .unwrap();
    assert_eq!(range_of(&b, 1), (0, 5));
    assert_eq!(range_of(&b, 2), (5, 23));
    assert_eq!(src_of(&b, 2), 3003 * 102);
    assert_eq!(range_of(&b, 3), (23, 28));
    // whole item
    b.execute(
        Command::RippleDelete {
            track: V1,
            range: SeqRange::new(fr(5), fr(23)),
        },
        &reg,
    )
    .unwrap();
    assert!(!b.project().contains_clip(ClipId(2)));
    assert_eq!(range_of(&b, 3), (5, 10));
    let err = b
        .execute(
            Command::RippleDelete {
                track: V1,
                range: SeqRange::new(fr(1), fr(2)),
            },
            &reg,
        )
        .unwrap_err();
    assert_eq!(err, CommandError::RangeInsideClip { clip: ClipId(1) });
    let err = b
        .execute(
            Command::RippleDelete {
                track: V2,
                range: SeqRange::new(fr(1), fr(2)),
            },
            &reg,
        )
        .unwrap_err();
    assert_eq!(err, CommandError::NotMagneticTrack(V2));
}

#[test]
fn reorder_repacks_v1() {
    let (mut b, reg) = setup();
    b.execute(
        Command::Reorder {
            clip: ClipId(3),
            to_index: 0,
        },
        &reg,
    )
    .unwrap();
    assert_eq!(range_of(&b, 3), (0, 5));
    assert_eq!(range_of(&b, 1), (5, 15));
    assert_eq!(range_of(&b, 2), (15, 35));
    assert_eq!(
        b.execute(
            Command::Reorder {
                clip: ClipId(3),
                to_index: 0
            },
            &reg
        )
        .unwrap_err(),
        CommandError::NoChange
    );
    assert_eq!(
        b.execute(
            Command::Reorder {
                clip: ClipId(3),
                to_index: 3
            },
            &reg
        )
        .unwrap_err(),
        CommandError::IndexOutOfRange { index: 3, len: 3 }
    );
}

#[test]
fn reorder_boundary_no_op() {
    // First clip cannot move left (index 0 -> -1 is out of bounds).
    let (mut b, reg) = setup();
    assert_eq!(
        b.execute(
            Command::Reorder {
                clip: ClipId(1),
                to_index: 0
            },
            &reg
        )
        .unwrap_err(),
        CommandError::NoChange
    );
    // Last clip cannot move right (index 2 -> 3 is out of bounds).
    assert_eq!(
        b.execute(
            Command::Reorder {
                clip: ClipId(2),
                to_index: 3
            },
            &reg
        )
        .unwrap_err(),
        CommandError::IndexOutOfRange { index: 3, len: 3 }
    );
}

#[test]
fn reorder_preserves_protected_and_metadata() {
    // Reorder only changes sequence positions; all clip metadata is preserved.
    let (mut b, reg) = setup();
    // Clips are created with protected=true in setup().
    let before = b.project().find_clip(ClipId(2)).unwrap().1.clone();
    assert!(before.protected, "clip 2 is protected before reorder");
    // Reorder clip 2 from index 1 to index 0.
    b.execute(
        Command::Reorder {
            clip: ClipId(2),
            to_index: 0,
        },
        &reg,
    )
    .unwrap();
    let after = b.project().find_clip(ClipId(2)).unwrap().1.clone();
    // Protected flag is preserved.
    assert!(after.protected, "protected flag preserved after reorder");
    // Content (media, source map) is preserved.
    assert_eq!(
        before.content, after.content,
        "content preserved after reorder"
    );
    // Duration is preserved (only sequence position changes).
    assert_eq!(
        before.duration(),
        after.duration(),
        "duration preserved after reorder"
    );
}

#[test]
fn reorder_undo_redo_restores_ordering() {
    // One undo restores original ordering; redo reapplies.
    let (mut b, reg) = setup();
    let original_order: Vec<_> = b
        .project()
        .track(V1)
        .unwrap()
        .ordered()
        .iter()
        .map(|c| c.id)
        .collect();
    // Reorder clip 3 from index 2 to index 0.
    b.execute(
        Command::Reorder {
            clip: ClipId(3),
            to_index: 0,
        },
        &reg,
    )
    .unwrap();
    let reordered: Vec<_> = b
        .project()
        .track(V1)
        .unwrap()
        .ordered()
        .iter()
        .map(|c| c.id)
        .collect();
    assert_ne!(original_order, reordered, "reorder changed the order");
    // Undo restores original ordering.
    b.undo(&reg).unwrap();
    let after_undo: Vec<_> = b
        .project()
        .track(V1)
        .unwrap()
        .ordered()
        .iter()
        .map(|c| c.id)
        .collect();
    assert_eq!(
        original_order, after_undo,
        "undo restores original ordering"
    );
    // Redo reapplies the reorder.
    b.redo(&reg).unwrap();
    let after_redo: Vec<_> = b
        .project()
        .track(V1)
        .unwrap()
        .ordered()
        .iter()
        .map(|c| c.id)
        .collect();
    assert_eq!(reordered, after_redo, "redo reapplies the reorder");
}

#[test]
fn move_between_magnetic_and_free_tracks() {
    let (mut b, reg) = setup();
    b.execute(
        Command::MoveClip {
            clip: ClipId(2),
            track: V2,
            start: fr(100),
        },
        &reg,
    )
    .unwrap();
    assert_eq!(range_of(&b, 3), (10, 15));
    assert_eq!(range_of(&b, 2), (100, 120));
    b.execute(
        Command::MoveClip {
            clip: ClipId(2),
            track: V1,
            start: fr(0),
        },
        &reg,
    )
    .unwrap();
    assert_eq!(range_of(&b, 2), (0, 20));
    assert_eq!(range_of(&b, 1), (20, 30));
    assert_eq!(range_of(&b, 3), (30, 35));
}

#[test]
fn unknown_targets_are_typed_errors() {
    let (mut b, reg) = setup();
    assert_eq!(
        b.execute(Command::RemoveClip { clip: ClipId(99) }, &reg)
            .unwrap_err(),
        CommandError::UnknownClip(ClipId(99))
    );
    let err = compile(
        &add(aero_core::ids::TrackId(99), 9, 0, 1, 0),
        b.project(),
        &reg,
    )
    .unwrap_err();
    assert_eq!(err, CommandError::UnknownTrack(aero_core::ids::TrackId(99)));
}

#[test]
fn undo_redo_and_new_edit_clears_redo() {
    let (mut b, reg) = setup();
    let h3 = b.snapshot_hash();
    assert_eq!(b.head(), Rev(3));
    b.undo(&reg).unwrap();
    assert_eq!(b.head(), Rev(4)); // undo is a new transaction
    b.redo(&reg).unwrap();
    assert_eq!(b.snapshot_hash(), h3);
    b.undo(&reg).unwrap();
    b.execute(add(V1, 4, 0, 1, 0), &reg).unwrap();
    assert_eq!(b.redo_depth(), 0);
    assert!(b.redo(&reg).is_err());
}

#[test]
fn stale_draft_is_rejected_even_if_main_returns_to_same_state() {
    let (mut b, reg) = setup();
    let mut d = b.create_draft(DraftId(1));
    d.execute(Command::RemoveClip { clip: ClipId(1) }, &reg)
        .unwrap();
    let h = b.snapshot_hash();
    b.execute(
        Command::Reorder {
            clip: ClipId(3),
            to_index: 0,
        },
        &reg,
    )
    .unwrap();
    b.undo(&reg).unwrap();
    assert_eq!(b.snapshot_hash(), h);
    assert_eq!(
        b.accept(&d, &reg),
        Err(AcceptError::Stale {
            base: Rev(3),
            head: Rev(5)
        })
    );
    assert_eq!(b.snapshot_hash(), h);
    // Regenerate on current main, then accept as one undo step.
    let mut d2 = b.create_draft(DraftId(2));
    d2.execute(Command::RemoveClip { clip: ClipId(1) }, &reg)
        .unwrap();
    d2.execute(
        Command::Reorder {
            clip: ClipId(3),
            to_index: 0,
        },
        &reg,
    )
    .unwrap();
    let depth = b.undo_depth();
    b.accept(&d2, &reg).unwrap();
    assert_eq!(b.undo_depth(), depth + 1);
    assert_eq!(b.snapshot_hash(), d2.snapshot_hash());
    b.undo(&reg).unwrap();
    assert_eq!(b.snapshot_hash(), h);
}

#[test]
fn canonical_bytes_shape() {
    let (b, _) = setup();
    let json = String::from_utf8(canonical_bytes(b.project())).unwrap();
    assert!(json.starts_with(r#"{"schema_version":2,"project":{"id":"prj_0000000000000007","frame_rate":"30000/1001","tracks":[{"id":"trk_0000000000000001","name":"V1","kind":"video","magnetic":true,"clips":{"clp_0000000000000001":"#));
    assert!(json.contains(r#""source":{"anchor":{"ticks":"300300","time_base":{"num":1,"den":90000}},"offset":{"num":"0","den":"1"}}"#));
}

#[test]
fn commands_reject_unknown_fields() {
    let ok = r#"{"type":"remove_clip","clip":"clp_0000000000000001"}"#;
    assert!(serde_json::from_str::<Command>(ok).is_ok());
    let bad = r#"{"type":"remove_clip","clip":"clp_0000000000000001","force":true}"#;
    assert!(serde_json::from_str::<Command>(bad).is_err());
}

/// Guard against a vacuous generator: over 1000 deterministic random
/// sequences every Command kind must commit many times.
#[test]
fn random_generator_exercises_every_command() {
    let reg = registry();
    let mut runner = TestRunner::new_with_rng(
        Config::default(),
        TestRng::deterministic_rng(RngAlgorithm::ChaCha),
    );
    let strategy = (rates(), acts(50));
    let mut ok = std::collections::BTreeMap::<&str, (u32, u32)>::new();
    for _ in 0..1000 {
        let (rate, acts) = strategy.new_tree(&mut runner).unwrap().current();
        let mut b = Branch::new(new_project(rate), &reg).unwrap();
        let mut ids = Minter::default();
        for a in &acts {
            let (name, committed) = match a {
                Act::Undo => ("undo", b.undo(&reg).is_ok()),
                Act::Redo => ("redo", b.redo(&reg).is_ok()),
                _ => match resolve(a, b.project(), &reg, &mut ids) {
                    Some(cmd) => (cmd.name(), b.execute(cmd, &reg).is_ok()),
                    None => continue,
                },
            };
            let e = ok.entry(name).or_default();
            e.0 += u32::from(committed);
            e.1 += 1;
        }
    }
    eprintln!("committed/attempted per kind: {ok:?}");
    for kind in [
        "add_clip",
        "remove_clip",
        "move_clip",
        "trim_clip",
        "split_clip",
        "ripple_delete",
        "reorder",
        "undo",
        "redo",
    ] {
        let (c, _) = ok.get(kind).copied().unwrap_or_default();
        assert!(c >= 200, "{kind} committed only {c} times");
    }
}

/// R2 regression: an extreme ripple range is rejected before any arithmetic,
/// and rejection leaves revision, hash and both stacks unchanged.
#[test]
fn extreme_ripple_ranges_are_rejected_without_side_effects() {
    let (mut b, reg) = setup();
    b.undo(&reg).unwrap(); // leave something on the redo stack too
    let state = |b: &Branch| (b.head(), b.snapshot_hash(), b.undo_depth(), b.redo_depth());
    let before = state(&b);
    let cases = [
        (i64::MIN, i64::MAX, CommandError::RangeOutOfBounds),
        (0, i64::MAX, CommandError::RangeOutOfBounds),
        (-F, F, CommandError::RangeOutOfBounds),
        (0, F + 1, CommandError::RangeMisaligned),
        (1, F, CommandError::RangeMisaligned),
        (i64::MAX - 1, i64::MAX, CommandError::RangeOutOfBounds),
        (F, F, CommandError::EmptyRange),
        (i64::MAX, i64::MIN, CommandError::EmptyRange),
    ];
    for (start, end, want) in cases {
        let cmd = Command::RippleDelete {
            track: V1,
            range: SeqRange::new(SeqTime(start), SeqTime(end)),
        };
        assert_eq!(b.execute(cmd, &reg).unwrap_err(), want, "[{start}, {end})");
        assert_eq!(state(&b), before);
    }
}

/// R2 companion: other Commands with extreme times are rejected cleanly.
#[test]
fn extreme_times_in_other_commands_are_rejected() {
    let (mut b, reg) = setup();
    let before = b.snapshot_hash();
    let extremes = [i64::MIN, i64::MIN + 1, -1, i64::MAX - 1, i64::MAX];
    for x in extremes {
        for y in extremes {
            let cmds = [
                Command::AddClip {
                    track: V2,
                    clip_id: ClipId(50),
                    content: src(0),
                    start: SeqTime(x),
                    duration: SeqTime(y),
                    protected: true,
                },
                Command::AddClip {
                    track: V1,
                    clip_id: ClipId(50),
                    content: src(0),
                    start: SeqTime(x),
                    duration: SeqTime(y),
                    protected: true,
                },
                Command::MoveClip {
                    clip: ClipId(2),
                    track: V2,
                    start: SeqTime(x),
                },
                Command::MoveClip {
                    clip: ClipId(2),
                    track: V1,
                    start: SeqTime(x),
                },
                Command::TrimClip {
                    clip: ClipId(2),
                    edge: Edge::In,
                    delta: SeqTime(x),
                },
                Command::TrimClip {
                    clip: ClipId(2),
                    edge: Edge::Out,
                    delta: SeqTime(y),
                },
                Command::SplitClip {
                    clip: ClipId(2),
                    at: SeqTime(x),
                    new_clip_id: ClipId(51),
                },
            ];
            for cmd in cmds {
                assert!(b.execute(cmd.clone(), &reg).is_err(), "{cmd:?}");
                assert_eq!(b.snapshot_hash(), before);
            }
        }
    }
    let cmd = Command::Reorder {
        clip: ClipId(2),
        to_index: usize::MAX,
    };
    assert!(matches!(
        b.execute(cmd, &reg),
        Err(CommandError::IndexOutOfRange { .. })
    ));
}

/// R3 regression: a 1/0 time base with zero endpoints must not admit a
/// positive-duration clip; every malformed registry row is a typed error.
#[test]
fn malformed_media_is_rejected_with_typed_errors() {
    let reg = registry();
    let mut b = Branch::new(new_project(RATE), &reg).unwrap();
    for (id, want) in [
        (9, ValidationError::InvalidTimeBase { media: MediaId(9) }),
        (10, ValidationError::InvalidTimeBase { media: MediaId(10) }),
        (11, ValidationError::InvalidTimeBase { media: MediaId(11) }),
        (
            12,
            ValidationError::InvalidAvailableRange { media: MediaId(12) },
        ),
        (
            13,
            ValidationError::InvalidAvailableRange { media: MediaId(13) },
        ),
    ] {
        let m = reg.get(MediaId(id)).unwrap();
        let content = ClipContent::Media {
            media: m.id,
            source: aero_core::source::SourceMap::new(m.available_start),
        };
        let cmd = Command::AddClip {
            track: V2,
            clip_id: ClipId(1),
            content,
            start: fr(0),
            duration: fr(1),
            protected: true,
        };
        assert_eq!(
            b.execute(cmd, &reg).unwrap_err(),
            CommandError::Invalid(want),
            "media {id}"
        );
    }
    assert_eq!(b.project().clip_count(), 0);
}

/// Items can reach exactly the 24 h cap but not cross it.
#[test]
fn clips_may_end_at_but_not_past_the_24h_cap() {
    let reg = registry();
    let mut b = Branch::new(new_project(FrameRate::Fps25), &reg).unwrap();
    let f = FrameRate::Fps25.frame_flicks();
    let cap = aero_core::time::MAX_SEQUENCE_FLICKS;
    assert_eq!(cap % f, 0);
    let title = |id| ClipContent::Title {
        text: format!("{id}"),
        style: Default::default(),
    };
    let ok = Command::AddClip {
        track: T1,
        clip_id: ClipId(1),
        content: title(1),
        start: SeqTime(cap - f),
        duration: SeqTime(f),
        protected: true,
    };
    b.execute(ok, &reg).unwrap();
    let past = Command::AddClip {
        track: T1,
        clip_id: ClipId(2),
        content: title(2),
        start: SeqTime(cap),
        duration: SeqTime(f),
        protected: true,
    };
    assert_eq!(
        b.execute(past, &reg).unwrap_err(),
        CommandError::Invalid(ValidationError::SequenceTooLong { clip: ClipId(2) })
    );
    let grow = Command::TrimClip {
        clip: ClipId(1),
        edge: Edge::Out,
        delta: SeqTime(f),
    };
    assert!(b.execute(grow, &reg).is_err());
}
