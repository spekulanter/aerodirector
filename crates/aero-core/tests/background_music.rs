//! Background music model, command, and snapshot tests.

use aero_core::command::Command;
use aero_core::history::Branch;
use aero_core::ids::ProjectId;
use aero_core::model::{BackgroundMusic, MediaRegistry, Project, ValidationError};
use aero_core::op::Op;
use aero_core::snapshot::{canonical_bytes, from_canonical_bytes};
use aero_core::time::FrameRate;
use std::path::PathBuf;

fn project() -> Project {
    Project::new_mvp(ProjectId(1), FrameRate::Fps29_97)
}

#[test]
fn new_project_has_no_background_music() {
    let p = project();
    assert!(p.background_music.is_none());
}

#[test]
fn set_background_music_command_emits_op() {
    let p = project();
    let media = MediaRegistry::default();
    let mut branch = Branch::new(p, &media).unwrap();

    let cmd = Command::SetBackgroundMusic {
        file_path: Some(PathBuf::from("/music/bgm.mp3")),
        volume_db: -6.0,
        start: aero_core::time::SeqTime::ZERO,
        shape: Default::default(),
    };
    let draft_id = aero_core::ids::DraftId(99);
    let mut draft = branch.create_draft(draft_id);
    draft.apply(draft.head(), vec![cmd], &media).unwrap();
    branch.accept(&draft, &media).unwrap();

    let bgm = branch.project().background_music.as_ref().unwrap();
    assert_eq!(bgm.file_path, PathBuf::from("/music/bgm.mp3"));
    assert!((bgm.volume_db - (-6.0)).abs() < f64::EPSILON);
}

#[test]
fn clear_background_music_command() {
    let mut p = project();
    p.background_music = Some(BackgroundMusic {
        file_path: PathBuf::from("/music/bgm.mp3"),
        volume_db: 0.0,
        start: aero_core::time::SeqTime::ZERO,
        shape: Default::default(),
    });
    let media = MediaRegistry::default();
    let mut branch = Branch::new(p, &media).unwrap();

    let cmd = Command::SetBackgroundMusic {
        file_path: None,
        volume_db: 0.0,
        start: aero_core::time::SeqTime::ZERO,
        shape: Default::default(),
    };
    let draft_id = aero_core::ids::DraftId(99);
    let mut draft = branch.create_draft(draft_id);
    draft.apply(draft.head(), vec![cmd], &media).unwrap();
    branch.accept(&draft, &media).unwrap();

    assert!(branch.project().background_music.is_none());
}

#[test]
fn background_music_volume_out_of_range_rejected() {
    let mut p = project();
    p.background_music = Some(BackgroundMusic {
        file_path: PathBuf::from("/music/bgm.mp3"),
        volume_db: 20.0, // > 12.0 dB max
        start: aero_core::time::SeqTime::ZERO,
        shape: Default::default(),
    });
    let media = MediaRegistry::default();
    let result = aero_core::model::validate(&p, &media);
    assert!(matches!(
        result,
        Err(ValidationError::BackgroundMusicVolumeOutOfRange { .. })
    ));
}

#[test]
fn background_music_nan_volume_rejected() {
    let mut p = project();
    p.background_music = Some(BackgroundMusic {
        file_path: PathBuf::from("/music/bgm.mp3"),
        volume_db: f64::NAN,
        start: aero_core::time::SeqTime::ZERO,
        shape: Default::default(),
    });
    let media = MediaRegistry::default();
    let result = aero_core::model::validate(&p, &media);
    assert!(matches!(
        result,
        Err(ValidationError::BackgroundMusicVolumeNaN)
    ));
}

#[test]
fn background_music_valid_range_accepted() {
    let mut p = project();
    p.background_music = Some(BackgroundMusic {
        file_path: PathBuf::from("/music/bgm.mp3"),
        volume_db: -60.0,
        start: aero_core::time::SeqTime::ZERO,
        shape: Default::default(),
    });
    let media = MediaRegistry::default();
    assert!(aero_core::model::validate(&p, &media).is_ok());

    p.background_music.as_mut().unwrap().volume_db = 12.0;
    assert!(aero_core::model::validate(&p, &media).is_ok());

    p.background_music.as_mut().unwrap().volume_db = 0.0;
    assert!(aero_core::model::validate(&p, &media).is_ok());
}

#[test]
fn snapshot_round_trip_preserves_background_music() {
    let mut p = project();
    p.background_music = Some(BackgroundMusic {
        file_path: PathBuf::from("/music/bgm.mp3"),
        volume_db: -10.5,
        start: aero_core::time::SeqTime::ZERO,
        shape: Default::default(),
    });
    let bytes = canonical_bytes(&p);
    let restored = from_canonical_bytes(&bytes).unwrap();
    assert_eq!(p, restored);
}

#[test]
fn snapshot_round_trip_preserves_none_background_music() {
    let p = project();
    let bytes = canonical_bytes(&p);
    let restored = from_canonical_bytes(&bytes).unwrap();
    assert!(restored.background_music.is_none());
}

#[test]
fn undo_redo_background_music() {
    let p = project();
    let media = MediaRegistry::default();
    let mut branch = Branch::new(p, &media).unwrap();

    // Set background music
    let cmd1 = Command::SetBackgroundMusic {
        file_path: Some(PathBuf::from("/music/bgm.mp3")),
        volume_db: -6.0,
        start: aero_core::time::SeqTime::ZERO,
        shape: Default::default(),
    };
    let draft_id1 = aero_core::ids::DraftId(99);
    let mut draft1 = branch.create_draft(draft_id1);
    draft1.apply(draft1.head(), vec![cmd1], &media).unwrap();
    branch.accept(&draft1, &media).unwrap();
    assert!(branch.project().background_music.is_some());

    // Undo
    let _rev_after_set = branch.head();
    branch.undo(&media).unwrap();
    assert!(branch.project().background_music.is_none());

    // Redo
    branch.redo(&media).unwrap();
    assert!(branch.project().background_music.is_some());
    let bgm = branch.project().background_music.as_ref().unwrap();
    assert_eq!(bgm.file_path, PathBuf::from("/music/bgm.mp3"));
}

#[test]
fn op_inverse_round_trip() {
    let before = Some(BackgroundMusic {
        file_path: PathBuf::from("/music/old.mp3"),
        volume_db: -3.0,
        start: aero_core::time::SeqTime::ZERO,
        shape: Default::default(),
    });
    let after = Some(BackgroundMusic {
        file_path: PathBuf::from("/music/new.mp3"),
        volume_db: -6.0,
        start: aero_core::time::SeqTime::ZERO,
        shape: Default::default(),
    });
    let op = Op::UpdateBackgroundMusic {
        before: before.clone(),
        after: after.clone(),
    };
    let inv = op.inverse();
    assert_eq!(
        inv,
        Op::UpdateBackgroundMusic {
            before: after,
            after: before,
        }
    );
}
