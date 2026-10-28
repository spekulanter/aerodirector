//! SRT import through the public session API: one atomic, undoable batch of
//! title clips, with the read model the renderer consumes.
use aero_api::{EditRequest, ProjectSession, Resolution, SessionError, SrtError};
use aero_core::{
    ids::{ClipId, ProjectId},
    time::{FLICKS_PER_SECOND, FrameRate, SeqTime},
};

fn session() -> ProjectSession {
    ProjectSession::new(
        ProjectId(1),
        FrameRate::Fps25,
        Resolution {
            width: 1920,
            height: 1080,
        },
    )
}

const SRT: &str =
    "1\n00:00:01,000 --> 00:00:02,000\nFirst\n\n2\n00:00:03,000 --> 00:00:04,000\nSecond\nline\n";

#[test]
fn import_places_exact_title_clips_and_reports() {
    let mut s = session();
    let rev = s.revision_state().revision;
    let report = s.import_srt(rev, SRT).unwrap();
    assert_eq!(report.imported, 2);
    let titles = s.timeline_view().unwrap().title_clips;
    assert_eq!(titles.len(), 2);
    assert_eq!(titles[0].text, "First");
    assert_eq!(titles[0].sequence_start.flicks(), FLICKS_PER_SECOND);
    assert_eq!(titles[0].duration.flicks(), FLICKS_PER_SECOND);
    assert_eq!(titles[1].text, "Second\nline");
    assert_eq!(titles[1].sequence_start.flicks(), 3 * FLICKS_PER_SECOND);
}

#[test]
fn import_is_one_undo_step_and_survives_save() {
    let mut s = session();
    let rev = s.revision_state().revision;
    let after = {
        s.import_srt(rev, SRT).unwrap();
        s.revision_state().revision
    };
    let dir = std::env::temp_dir().join(format!("aero-srt-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("p.aero");
    s.save(&path).unwrap();
    let reopened = ProjectSession::open(&path).unwrap();
    assert_eq!(reopened.timeline_view().unwrap().title_clips.len(), 2);
    std::fs::remove_dir_all(&dir).ok();

    s.undo(after).unwrap();
    assert!(s.timeline_view().unwrap().title_clips.is_empty());
}

#[test]
fn malformed_file_changes_nothing_and_explains_why() {
    let mut s = session();
    let rev = s.revision_state().revision;
    let err = s
        .import_srt(
            rev,
            "1\n00:00:01,000 --> 00:00:02,000\nok\n\n2\nnot a time\nx\n",
        )
        .unwrap_err();
    assert!(matches!(
        err,
        SessionError::Srt(SrtError::Malformed { line: 6, .. })
    ));
    assert!(err.to_string().contains("line 6"));
    assert_eq!(s.revision_state().revision, rev);
    assert!(s.timeline_view().unwrap().title_clips.is_empty());
}

#[test]
fn stale_revision_is_refused() {
    let mut s = session();
    let rev = s.revision_state().revision;
    s.import_srt(rev, SRT).unwrap();
    assert!(matches!(
        s.import_srt(rev, SRT),
        Err(SessionError::StaleRevision { .. })
    ));
}

#[test]
fn occupied_title_track_is_refused_atomically() {
    let mut s = session();
    let rev = s.revision_state().revision;
    s.apply(
        rev,
        EditRequest::AddTitle {
            clip_id: ClipId(1),
            text: "existing".into(),
            at: SeqTime::from_flicks(0),
            duration: SeqTime::from_flicks(2 * FLICKS_PER_SECOND),
        },
    )
    .unwrap();
    let rev = s.revision_state().revision;
    let err = s.import_srt(rev, SRT).unwrap_err();
    assert!(matches!(
        err,
        SessionError::Srt(SrtError::TitleTrackOccupied)
    ));
    assert_eq!(s.timeline_view().unwrap().title_clips.len(), 1);
}

#[test]
fn more_than_one_batch_of_cues_imports_atomically() {
    let mut s = session();
    let rev = s.revision_state().revision;
    let mut src = String::new();
    for i in 0..120 {
        src += &format!(
            "{}\n00:{:02}:{:02},000 --> 00:{:02}:{:02},500\nc{i}\n\n",
            i + 1,
            i / 60,
            i % 60,
            i / 60,
            i % 60
        );
    }
    let report = s.import_srt(rev, &src).unwrap();
    assert_eq!(report.imported, 120);
    assert_eq!(s.timeline_view().unwrap().title_clips.len(), 120);
}
