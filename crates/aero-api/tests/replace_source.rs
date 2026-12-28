//! Replace a clip's source: the clip keeps its place, length and settings.
use aero_api::{EditRequest, MediaDescriptor, ProjectSession, Resolution};
use aero_core::{
    history::Rev,
    ids::{ClipId, MediaId, ProjectId},
    source::ExactTime,
    time::{FrameRate, Rational32, SrcTime},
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
fn sec(n: i128) -> ExactTime {
    ExactTime::new(n, 1).unwrap()
}
fn append(id: u64, a: i128, len: i128) -> EditRequest {
    EditRequest::Append {
        clip_id: ClipId(id),
        media_id: MediaId(2),
        source_in: sec(a),
        source_out: sec(a + len),
    }
}
fn replace(id: u64, source_in: ExactTime) -> EditRequest {
    EditRequest::ReplaceSource {
        clip_id: ClipId(id),
        media_id: MediaId(2),
        source_in,
    }
}
fn clip(s: &ProjectSession, id: u64) -> aero_api::TimelineClip {
    s.timeline_view()
        .unwrap()
        .clips
        .into_iter()
        .find(|c| c.clip_id == ClipId(id))
        .unwrap()
}
fn rev(s: &ProjectSession) -> Rev {
    s.revision_state().revision
}

#[test]
fn replace_keeps_place_and_length_and_is_undoable() {
    let mut s = session();
    s.apply(rev(&s), append(1, 0, 4)).unwrap();
    s.apply(rev(&s), append(2, 20, 4)).unwrap();
    let before = clip(&s, 1);
    let hash = s.snapshot_hash();
    s.apply(rev(&s), replace(1, sec(100))).unwrap();
    let after = clip(&s, 1);
    assert_eq!(after.sequence_start, before.sequence_start);
    assert_eq!(after.duration, before.duration);
    assert_eq!(after.source_in, sec(100));
    assert_eq!(after.source_out, sec(104));
    assert_eq!(clip(&s, 2).source_in, sec(20), "neighbour untouched");
    s.undo(rev(&s)).unwrap();
    assert_eq!(s.snapshot_hash(), hash);
}

#[test]
fn replace_outside_media_is_rejected_without_change() {
    let mut s = session();
    s.apply(rev(&s), append(1, 0, 4)).unwrap();
    let hash = s.snapshot_hash();
    let r = rev(&s);
    // The media is 400 s long; 399 s + 4 s runs past the end.
    assert!(s.apply(r, replace(1, sec(399))).is_err());
    assert!(s.apply(r, replace(1, sec(-1))).is_err());
    assert_eq!(s.snapshot_hash(), hash);
    assert_eq!(rev(&s), r);
}

#[test]
fn replacing_a_generated_clip_protects_it() {
    let mut s = session();
    s.apply_automatic_batch(rev(&s), vec![append(1, 0, 4)])
        .unwrap();
    assert!(!clip(&s, 1).protected);
    s.apply(rev(&s), replace(1, sec(50))).unwrap();
    assert!(clip(&s, 1).protected);
}

#[test]
fn replace_of_unknown_clip_or_media_is_rejected() {
    let mut s = session();
    s.apply(rev(&s), append(1, 0, 4)).unwrap();
    let r = rev(&s);
    assert!(s.apply(r, replace(9, sec(10))).is_err());
    let bad_media = EditRequest::ReplaceSource {
        clip_id: ClipId(1),
        media_id: MediaId(77),
        source_in: sec(10),
    };
    assert!(s.apply(r, bad_media).is_err());
}
