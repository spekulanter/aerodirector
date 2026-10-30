//! Command/history regressions across every sequence grid and source base.
mod common;
use aero_core::command::{Command, CommandError, Edge};
use aero_core::history::Branch;
use aero_core::ids::{ClipId, DraftId, MediaId};
use aero_core::model::{ClipContent, MediaInfo, MediaRegistry, V1, V2, ValidationError};
use aero_core::snapshot::{canonical_bytes, from_canonical_bytes};
use aero_core::source::{ExactTime, SourceMap, SourceMapError};
use aero_core::time::{FLICKS_PER_SECOND, FrameRate, Rational32, SeqRange, SeqTime, SrcTime};
use common::big::big;

fn source(branch: &Branch, id: u64) -> SourceMap {
    match branch.project().find_clip(ClipId(id)).unwrap().1.content {
        ClipContent::Media { source, .. } => source,
        _ => panic!("media expected"),
    }
}
fn assert_offset(map: SourceMap, flicks: i64) {
    // Independent equality by arbitrary-precision cross products.
    assert_eq!(
        big(map.offset.num).mul(&big(FLICKS_PER_SECOND)),
        big(flicks).mul(&big(map.offset.den))
    );
    assert_eq!(map.anchor.ticks, -1000);
}

#[test]
fn every_grid_preserves_phase_through_trim_split_ripple_and_placement() {
    for rate in FrameRate::ALL {
        for tb in [
            Rational32::new(1, 1000),
            Rational32::new(1, 90000),
            Rational32::new(1, 1_000_000_000),
            Rational32::new(1001, 60000),
        ] {
            let mut reg = MediaRegistry::default();
            reg.insert(MediaInfo {
                id: MediaId(1),
                time_base: tb,
                available_start: SrcTime::new(-1000, tb),
                available_end: SrcTime::new(10_000_000_000, tb),
                has_video: true,
                has_audio: true,
            });
            let mut b = Branch::new(common::new_project(rate), &reg).unwrap();
            let f = rate.frame_flicks();
            let add = |id, start| Command::AddClip {
                track: V1,
                clip_id: ClipId(id),
                content: ClipContent::Media {
                    media: MediaId(1),
                    source: SourceMap::new(SrcTime::new(-1000, tb)),
                },
                start: SeqTime(start * f),
                duration: SeqTime(20 * f),
                protected: true,
            };
            b.execute(add(1, 0), &reg).unwrap();
            b.execute(add(2, 20), &reg).unwrap();
            let before = b.snapshot_hash();
            let mut draft = b.create_draft(DraftId(1));
            draft
                .execute(
                    Command::TrimClip {
                        clip: ClipId(1),
                        edge: Edge::In,
                        delta: SeqTime(f),
                    },
                    &reg,
                )
                .unwrap();
            draft
                .execute(
                    Command::SplitClip {
                        clip: ClipId(1),
                        at: SeqTime(5 * f),
                        new_clip_id: ClipId(3),
                    },
                    &reg,
                )
                .unwrap();
            b.accept(&draft, &reg).unwrap();
            assert_offset(source(&b, 1), f);
            assert_offset(source(&b, 3), 6 * f);
            b.undo(&reg).unwrap();
            assert_eq!(b.snapshot_hash(), before);
            b.redo(&reg).unwrap();
            assert_eq!(b.snapshot_hash(), draft.snapshot_hash());
            // Deletes tail of left plus head of right; right retains original
            // source position at frame 8 despite moving to sequence frame 3.
            b.execute(
                Command::RippleDelete {
                    track: V1,
                    range: SeqRange::new(SeqTime(3 * f), SeqTime(7 * f)),
                },
                &reg,
            )
            .unwrap();
            assert_offset(source(&b, 3), 8 * f);
            assert_offset(source(&b, 2), 0);
            let preserved = source(&b, 3);
            b.execute(
                Command::Reorder {
                    clip: ClipId(3),
                    to_index: 0,
                },
                &reg,
            )
            .unwrap();
            assert_eq!(source(&b, 3), preserved);
            b.execute(
                Command::MoveClip {
                    clip: ClipId(3),
                    track: V2,
                    start: SeqTime(100 * f),
                },
                &reg,
            )
            .unwrap();
            assert_eq!(source(&b, 3), preserved);
            common::check_invariants(b.project(), &reg).unwrap();
        }
    }
}

#[test]
fn malformed_and_overflow_maps_reject_without_touching_history() {
    let reg = common::registry();
    let mut b = Branch::new(common::new_project(FrameRate::Fps29_97), &reg).unwrap();
    let f = FrameRate::Fps29_97.frame_flicks();
    let anchor = reg.get(MediaId(4)).unwrap().available_start;
    let add = |id, offset| Command::AddClip {
        track: V2,
        clip_id: ClipId(id),
        content: ClipContent::Media {
            media: MediaId(4),
            source: SourceMap {
                anchor,
                offset,
                speed_pct: 100,
            },
        },
        start: SeqTime::ZERO,
        duration: SeqTime(10 * f),
        protected: true,
    };
    b.execute(add(1, ExactTime::ZERO), &reg).unwrap();
    b.undo(&reg).unwrap(); // preserve nonempty redo while rejecting input
    let before = (b.head(), b.snapshot_hash(), b.undo_depth(), b.redo_depth());
    for (offset, error) in [
        (ExactTime { num: 2, den: 4 }, SourceMapError::InvalidOffset),
        (ExactTime { num: 0, den: 0 }, SourceMapError::InvalidOffset),
        (
            ExactTime {
                num: i128::MAX,
                den: 1,
            },
            SourceMapError::Overflow,
        ),
    ] {
        assert_eq!(
            b.execute(add(2, offset), &reg),
            Err(CommandError::Invalid(ValidationError::InvalidSourceMap {
                clip: ClipId(2),
                error
            }))
        );
        assert_eq!(
            (b.head(), b.snapshot_hash(), b.undo_depth(), b.redo_depth()),
            before
        );
    }
}

#[test]
fn snapshot_v2_rejects_v1_newer_and_unknown_fields() {
    let project = common::new_project(FrameRate::Fps29_97);
    let bytes = canonical_bytes(&project);
    assert_eq!(from_canonical_bytes(&bytes).unwrap(), project);
    let mut json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    for version in [1, 3] {
        json["schema_version"] = version.into();
        assert!(from_canonical_bytes(&serde_json::to_vec(&json).unwrap()).is_err());
    }
    assert!(from_canonical_bytes(&serde_json::to_vec(&project).unwrap()).is_err());
    json["schema_version"] = 2.into();
    json["extra"] = true.into();
    assert!(from_canonical_bytes(&serde_json::to_vec(&json).unwrap()).is_err());
}
