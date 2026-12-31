//! Tests for transition (dissolve) support in the project model and commands.

use aero_core::command::{Command, compile};
use aero_core::ids::{ClipId, MediaId};
use aero_core::model::{ClipContent, MediaRegistry, Project, TransitionKind, V1};
use aero_core::source::SourceMap;
use aero_core::time::{FrameRate, Rational32, SeqTime, SrcTime};

const RATE: FrameRate = FrameRate::Fps29_97;
const F: i64 = RATE.frame_flicks();

fn media_registry() -> MediaRegistry {
    let mut reg = MediaRegistry::default();
    reg.insert(aero_core::model::MediaInfo {
        id: MediaId(1),
        time_base: Rational32::new(1, 90_000),
        available_start: SrcTime::new(0, Rational32::new(1, 90_000)),
        available_end: SrcTime::new(9_000_000, Rational32::new(1, 90_000)),
        has_video: true,
        has_audio: false,
    });
    reg
}

fn new_project() -> Project {
    Project::new_mvp(aero_core::ids::ProjectId(1), RATE)
}

fn media_content() -> ClipContent {
    ClipContent::Media {
        media: MediaId(1),
        source: SourceMap::new(SrcTime::new(0, Rational32::new(1, 90_000))),
    }
}

#[test]
fn transition_field_defaults_to_zero() {
    let project = new_project();
    let reg = media_registry();

    // Add a clip without transition
    let cmd = Command::AddClip {
        track: V1,
        clip_id: ClipId(1),
        content: media_content(),
        start: SeqTime(0),
        duration: SeqTime(10 * F),
        protected: true,
    };

    let ops = compile(&cmd, &project, &reg).unwrap();
    let mut project_after = project.clone();
    ops.apply(&mut project_after).unwrap();

    let clip = project_after.find_clip(ClipId(1)).unwrap().1;
    assert_eq!(clip.transition_in_frames, 0);
    let legacy_json = serde_json::to_value(clip).unwrap();
    assert!(legacy_json.get("transition_kind").is_none());
    let restored: aero_core::model::Clip = serde_json::from_value(legacy_json).unwrap();
    assert_eq!(restored.transition_kind, TransitionKind::Fade);
}

#[test]
fn set_transition_command_updates_clip() {
    let mut project = new_project();
    let reg = media_registry();

    // Add a clip
    let cmd = Command::AddClip {
        track: V1,
        clip_id: ClipId(1),
        content: media_content(),
        start: SeqTime(0),
        duration: SeqTime(10 * F),
        protected: true,
    };
    let ops = compile(&cmd, &project, &reg).unwrap();
    ops.apply(&mut project).unwrap();

    // Set transition
    let cmd = Command::SetTransition {
        kind: TransitionKind::WipeLeft,
        clip: ClipId(1),
        frames: 24,
    };
    let ops = compile(&cmd, &project, &reg).unwrap();
    ops.apply(&mut project).unwrap();

    let clip = project.find_clip(ClipId(1)).unwrap().1;
    assert_eq!(clip.transition_in_frames, 24);
    assert_eq!(clip.transition_kind, TransitionKind::WipeLeft);
}

#[test]
fn set_transition_undo_restores_zero() {
    let mut project = new_project();
    let reg = media_registry();

    // Add a clip
    let cmd = Command::AddClip {
        track: V1,
        clip_id: ClipId(1),
        content: media_content(),
        start: SeqTime(0),
        duration: SeqTime(10 * F),
        protected: true,
    };
    let ops = compile(&cmd, &project, &reg).unwrap();
    ops.apply(&mut project).unwrap();

    // Set transition
    let cmd = Command::SetTransition {
        kind: TransitionKind::Fade,
        clip: ClipId(1),
        frames: 24,
    };
    let ops = compile(&cmd, &project, &reg).unwrap();
    let inverse = ops.inverse();
    ops.apply(&mut project).unwrap();

    // Undo
    inverse.apply(&mut project).unwrap();

    let clip = project.find_clip(ClipId(1)).unwrap().1;
    assert_eq!(clip.transition_in_frames, 0);
    assert_eq!(clip.transition_kind, TransitionKind::Fade);
}

#[test]
fn transition_kinds_are_closed_and_serialize_legacy_fade_by_default() {
    let names = [
        (TransitionKind::Fade, "fade"),
        (TransitionKind::WipeLeft, "wipeleft"),
        (TransitionKind::WipeRight, "wiperight"),
        (TransitionKind::WipeUp, "wipeup"),
        (TransitionKind::WipeDown, "wipedown"),
        (TransitionKind::SlideLeft, "slideleft"),
        (TransitionKind::SlideRight, "slideright"),
        (TransitionKind::SlideUp, "slideup"),
        (TransitionKind::SlideDown, "slidedown"),
        (TransitionKind::FadeBlack, "fadeblack"),
        (TransitionKind::FadeWhite, "fadewhite"),
        (TransitionKind::CircleOpen, "circleopen"),
        (TransitionKind::CircleClose, "circleclose"),
        (TransitionKind::Radial, "radial"),
        (TransitionKind::ZoomIn, "zoomin"),
        (TransitionKind::Pixelize, "pixelize"),
        (TransitionKind::SmoothLeft, "smoothleft"),
        (TransitionKind::SmoothRight, "smoothright"),
    ];
    for (kind, filter_name) in names {
        assert_eq!(kind.xfade_name(), Some(filter_name));
        assert_eq!(
            serde_json::to_string(&kind).unwrap(),
            format!("\"{filter_name}\"")
        );
    }
    assert!(serde_json::from_str::<TransitionKind>("\"arbitrary_filter\"").is_err());
    // Saved under its own name, drawn as a soft blend.
    assert_eq!(
        serde_json::to_string(&TransitionKind::Dissolve).unwrap(),
        "\"dissolve\""
    );
    assert_eq!(TransitionKind::Dissolve.xfade_name(), Some("fade"));
}

#[test]
fn backward_compatible_serialization_omits_zero_transition() {
    let clip = aero_core::model::Clip {
        id: ClipId(1),
        seq: aero_core::time::SeqRange::new(SeqTime(0), SeqTime(10 * F)),
        content: media_content(),
        protected: true,
        muted: false,
        audio_gain_db: 0.0,
        audio_fade_in: SeqTime::ZERO,
        audio_fade_out: SeqTime::ZERO,
        transition_in_frames: 0,
        transition_kind: aero_core::model::TransitionKind::Fade,
        look: Default::default(),
        ramp: Default::default(),
        motion: Default::default(),
        effect: Default::default(),
        effect_range: None,
        adjust: Default::default(),
    };

    let json = serde_json::to_string(&clip).unwrap();
    assert!(!json.contains("transition_in_frames"));
}

#[test]
fn backward_compatible_deserialization_defaults_to_zero() {
    // Create a clip with transition_in_frames = 0, serialize it,
    // remove the field from JSON, then deserialize - should default to 0
    let clip = aero_core::model::Clip {
        id: ClipId(1),
        seq: aero_core::time::SeqRange::new(SeqTime(0), SeqTime(10 * F)),
        content: media_content(),
        protected: true,
        muted: false,
        audio_gain_db: 0.0,
        audio_fade_in: SeqTime::ZERO,
        audio_fade_out: SeqTime::ZERO,
        transition_in_frames: 0,
        transition_kind: aero_core::model::TransitionKind::Fade,
        look: Default::default(),
        ramp: Default::default(),
        motion: Default::default(),
        effect: Default::default(),
        effect_range: None,
        adjust: Default::default(),
    };

    let mut json_value = serde_json::to_value(&clip).unwrap();
    // Remove the transition_in_frames field to simulate old JSON
    if let Some(obj) = json_value.as_object_mut() {
        obj.remove("transition_in_frames");
    }

    let deserialized: aero_core::model::Clip = serde_json::from_value(json_value).unwrap();
    assert_eq!(deserialized.transition_in_frames, 0);
}

#[test]
fn serialization_includes_nonzero_transition() {
    let clip = aero_core::model::Clip {
        id: ClipId(1),
        seq: aero_core::time::SeqRange::new(SeqTime(0), SeqTime(10 * F)),
        content: media_content(),
        protected: true,
        muted: false,
        audio_gain_db: 0.0,
        audio_fade_in: SeqTime::ZERO,
        audio_fade_out: SeqTime::ZERO,
        transition_in_frames: 24,
        transition_kind: aero_core::model::TransitionKind::Fade,
        look: Default::default(),
        ramp: Default::default(),
        motion: Default::default(),
        effect: Default::default(),
        effect_range: None,
        adjust: Default::default(),
    };

    let json = serde_json::to_string(&clip).unwrap();
    assert!(json.contains("transition_in_frames"));
    assert!(json.contains("24"));
}
