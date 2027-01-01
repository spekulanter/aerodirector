//! Titles, effects and shot notes through the project API and project files.
use aero_api::{
    EditRequest, FilmMusic, MediaDescriptor, NoteError, ProjectSession, Resolution, SessionError,
    ShotNote, ShotRole,
};
use aero_core::{
    history::Rev,
    ids::{ClipId, MediaId, ProjectId},
    model::CreativeLook,
    source::ExactTime,
    style::{
        Bars, ClipMotion, ColorAdjust, Finish, SpeedRamp, TitleAnimation, TitleDesign,
        TitlePosition, TitleStyle,
    },
    time::{FrameRate, Rational32, SeqTime, SrcTime},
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
        id: MediaId(1),
        original_path: "a.mp4".into(),
        proxy_path: None,
        frame_rate: Rational32::new(25, 1),
        time_base: Rational32::new(1, 25),
        frame_count: 500,
        duration: SrcTime::new(500, Rational32::new(1, 25)),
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
    s.apply(
        Rev(0),
        EditRequest::Append {
            clip_id: ClipId(1),
            media_id: MediaId(1),
            source_in: ExactTime::ZERO,
            source_out: ExactTime::new(4, 1).unwrap(),
        },
    )
    .unwrap();
    s
}

fn seconds(n: i64) -> SeqTime {
    SeqTime(n * aero_core::time::FLICKS_PER_SECOND)
}

fn note(from: u64, to: u64, rating: u8) -> ShotNote {
    ShotNote {
        media_id: MediaId(1),
        source_in_frame: from,
        source_out_frame: to,
        rating,
        role: ShotRole::Hero,
        subject: "jazero".into(),
        note: String::new(),
        moment: None,
    }
}

struct Temp(std::path::PathBuf);
impl Temp {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("aero-api-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
    fn file(&self) -> std::path::PathBuf {
        self.0.join("project.json")
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn a_styled_film_is_one_step_back_and_opens_again() {
    let mut s = session();
    let design = TitleDesign {
        subtitle: "leto".into(),
        style: TitleStyle::Bold,
        position: TitlePosition::LowerCenter,
        animation: TitleAnimation::Rise,
        ..TitleDesign::default()
    };
    let adjust = ColorAdjust {
        shadows: 20,
        ..ColorAdjust::default()
    };
    let finish = Finish {
        bars: Bars::Cinema,
        grain: 15,
        ..Finish::default()
    };
    s.apply_automatic_batch(
        Rev(1),
        vec![
            EditRequest::AddTitle {
                clip_id: ClipId(2),
                text: "Jazero".into(),
                design: design.clone(),
                at: seconds(1),
                duration: seconds(2),
            },
            EditRequest::SetLook {
                look: CreativeLook::GoldenHour,
            },
            EditRequest::SetAdjust { adjust },
            EditRequest::SetFinish { finish },
            EditRequest::SetBackgroundMusic {
                file_path: Some("song.mp3".into()),
                volume_db: -3.0,
                start: seconds(12),
                shape: Default::default(),
            },
        ],
    )
    .unwrap();
    let view = s.timeline_view().unwrap();
    assert_eq!(view.titles.len(), 1);
    assert_eq!(view.titles[0].design, design);
    assert_eq!(view.titles[0].sequence_start, seconds(1));
    assert!(!view.titles[0].protected);
    assert_eq!(view.style.look, CreativeLook::GoldenHour);
    assert_eq!((view.style.adjust, view.style.finish), (adjust, finish));
    assert_eq!(
        view.style.music,
        Some(FilmMusic {
            file: "song.mp3".into(),
            volume_db: -3.0,
            start: seconds(12)
        })
    );

    let temp = Temp::new("style");
    s.save(temp.file()).unwrap();
    let opened = ProjectSession::open(temp.file()).unwrap();
    assert_eq!(opened.timeline_view().unwrap(), view);

    s.undo(Rev(2)).unwrap();
    let view = s.timeline_view().unwrap();
    assert!(view.titles.is_empty() && view.style == Default::default());
}

#[test]
fn a_persons_change_to_an_effect_protects_the_clip() {
    let mut s = session();
    let source_in = ExactTime::new(6, 1).unwrap();
    s.apply_automatic_batch(
        Rev(1),
        vec![
            EditRequest::Append {
                clip_id: ClipId(2),
                media_id: MediaId(1),
                source_in,
                source_out: ExactTime::new(9, 1).unwrap(),
            },
            EditRequest::AddTitle {
                clip_id: ClipId(3),
                text: "Návrh".into(),
                design: TitleDesign::default(),
                at: seconds(0),
                duration: seconds(1),
            },
        ],
    )
    .unwrap();
    s.apply_batch(
        Rev(2),
        vec![
            EditRequest::SetMotion {
                clip_id: ClipId(2),
                motion: ClipMotion::PullOut,
            },
            EditRequest::SetTitle {
                clip_id: ClipId(3),
                text: "Moje jazero".into(),
                design: TitleDesign::default(),
            },
        ],
    )
    .unwrap();
    let view = s.timeline_view().unwrap();
    assert!(view.clips.iter().all(|c| c.protected));
    assert!(view.titles[0].protected);
    // The AI may no longer touch either of them.
    for request in [
        EditRequest::SetSpeedRamp {
            clip_id: ClipId(2),
            ramp: SpeedRamp::SpeedUp,
        },
        EditRequest::Delete { clip_id: ClipId(3) },
    ] {
        assert!(matches!(
            s.apply_automatic_batch(Rev(3), vec![request]),
            Err(SessionError::Protection(_))
        ));
    }
    assert!(matches!(
        s.apply(
            Rev(3),
            EditRequest::SetTitle {
                clip_id: ClipId(1),
                text: "x".into(),
                design: TitleDesign::default(),
            }
        ),
        Err(SessionError::NotATitle(ClipId(1)))
    ));
}

#[test]
fn a_new_note_replaces_the_ones_it_overlaps_and_notes_are_saved() {
    let mut s = session();
    s.note_shots(vec![note(200, 300, 3), note(0, 100, 4), note(100, 200, 2)])
        .unwrap();
    s.note_shots(vec![ShotNote {
        subject: "  západ\nnad   jazerom ".into(),
        ..note(50, 150, 5)
    }])
    .unwrap();
    let ranges: Vec<_> = s
        .shot_notes()
        .iter()
        .map(|n| (n.source_in_frame, n.source_out_frame, n.rating))
        .collect();
    assert_eq!(ranges, [(50, 150, 5), (200, 300, 3)]);
    assert_eq!(s.shot_notes()[0].subject, "západ nad jazerom");
    // Notes do not make a new revision and undo does not remove them.
    assert_eq!(s.revision_state().revision, Rev(1));

    let temp = Temp::new("notes");
    s.save(temp.file()).unwrap();
    let opened = ProjectSession::open(temp.file()).unwrap();
    assert_eq!(opened.shot_notes(), s.shot_notes());
}

#[test]
fn a_bad_note_changes_nothing() {
    let mut s = session();
    s.note_shots(vec![note(0, 100, 4)]).unwrap();
    let mut foreign = note(0, 10, 3);
    foreign.media_id = MediaId(9);
    for (bad, want) in [
        (
            note(100, 100, 3),
            NoteError::BadRange {
                index: 1,
                media: MediaId(1),
            },
        ),
        (
            note(400, 501, 3),
            NoteError::BadRange {
                index: 1,
                media: MediaId(1),
            },
        ),
        (
            note(0, 10, 6),
            NoteError::BadRating {
                index: 1,
                rating: 6,
            },
        ),
        (
            foreign,
            NoteError::UnknownMedia {
                index: 1,
                media: MediaId(9),
            },
        ),
    ] {
        let error = s.note_shots(vec![note(0, 50, 1), bad]).unwrap_err();
        assert!(matches!(error, SessionError::Note(e) if e == want));
        assert_eq!(s.shot_notes(), [note(0, 100, 4)]);
    }
}

#[test]
fn a_version_2_project_opens_without_notes() {
    let temp = Temp::new("v2");
    session().save(temp.file()).unwrap();
    let mut value: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(temp.file()).unwrap()).unwrap();
    value["format_version"] = 2.into();
    value.as_object_mut().unwrap().remove("notes");
    std::fs::write(temp.file(), value.to_string()).unwrap();
    let opened = ProjectSession::open(temp.file()).unwrap();
    assert!(opened.shot_notes().is_empty());
    assert_eq!(opened.timeline_view().unwrap().clips.len(), 1);
}
