//! Constant clip speed: the clip keeps its place and length, the source span scales.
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
        frame_count: 250,
        duration: SrcTime::new(250, Rational32::new(1, 25)),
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
fn rev(s: &ProjectSession) -> Rev {
    s.revision_state().revision
}
fn append(s: &mut ProjectSession, id: u64, a: i128, len: i128) {
    s.apply(
        rev(s),
        EditRequest::Append {
            clip_id: ClipId(id),
            media_id: MediaId(2),
            source_in: sec(a),
            source_out: sec(a + len),
        },
    )
    .unwrap();
}
fn speed(s: &mut ProjectSession, id: u64, pct: u16) -> Result<Rev, aero_api::SessionError> {
    s.apply(
        rev(s),
        EditRequest::SetSpeed {
            clip_id: ClipId(id),
            speed_pct: pct,
        },
    )
}
fn clip(s: &ProjectSession, id: u64) -> aero_api::TimelineClip {
    s.timeline_view()
        .unwrap()
        .clips
        .into_iter()
        .find(|c| c.clip_id == ClipId(id))
        .unwrap()
}

#[test]
fn double_speed_covers_twice_the_source_in_the_same_time() {
    let mut s = session();
    append(&mut s, 1, 2, 4);
    let before = clip(&s, 1);
    let hash = s.snapshot_hash();
    speed(&mut s, 1, 200).unwrap();
    let after = clip(&s, 1);
    assert_eq!(after.sequence_start, before.sequence_start);
    assert_eq!(after.duration, before.duration);
    assert_eq!(after.source_in, sec(2));
    assert_eq!(after.source_out, sec(10));
    assert_eq!(after.speed_pct, 200);
    assert!(after.protected);
    s.undo(rev(&s)).unwrap();
    assert_eq!(s.snapshot_hash(), hash);
    assert_eq!(clip(&s, 1).speed_pct, 100);
}

#[test]
fn half_speed_covers_half_the_source() {
    let mut s = session();
    append(&mut s, 1, 0, 4);
    speed(&mut s, 1, 50).unwrap();
    assert_eq!(clip(&s, 1).source_out, sec(2));
}

#[test]
fn speed_outside_the_range_or_past_the_media_is_refused() {
    let mut s = session();
    append(&mut s, 1, 0, 6);
    for bad in [0u16, 24, 801, 5000] {
        assert!(speed(&mut s, 1, bad).is_err(), "{bad}");
    }
    // 6 s at 2x needs 12 s of source but the media is 10 s long.
    assert!(speed(&mut s, 1, 200).is_err());
    assert_eq!(clip(&s, 1).speed_pct, 100);
}

#[test]
fn split_and_trim_keep_the_speed_and_exact_source_mapping() {
    let mut s = session();
    append(&mut s, 1, 0, 4);
    speed(&mut s, 1, 200).unwrap();
    s.apply(
        rev(&s),
        EditRequest::Split {
            clip_id: ClipId(1),
            right_clip_id: ClipId(2),
            at: aero_core::time::SeqTime(2 * aero_core::time::FLICKS_PER_SECOND),
        },
    )
    .unwrap();
    let (a, b) = (clip(&s, 1), clip(&s, 2));
    assert_eq!(a.source_out, b.source_in);
    assert_eq!(a.source_out, sec(4));
    assert_eq!((a.speed_pct, b.speed_pct), (200, 200));
}
