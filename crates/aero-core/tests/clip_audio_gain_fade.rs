//! Per-clip audio gain and fade validation tests.

use aero_core::ids::{ClipId, MediaId, ProjectId, TrackId};
use aero_core::model::{
    AUDIO_GRID, Clip, ClipContent, MediaInfo, MediaRegistry, Project, Track, TrackKind,
    ValidationError,
};
use aero_core::source::SourceMap;
use aero_core::time::{FrameRate, Rational32, SeqRange, SeqTime, SrcTime};

fn make_media_with_audio() -> (MediaRegistry, MediaId) {
    let mut media = MediaRegistry::default();
    let id = MediaId(1);
    let tb = Rational32::new(1, 48_000);
    let info = MediaInfo {
        id,
        time_base: tb,
        available_start: SrcTime::new(0, tb),
        available_end: SrcTime::new(10 * 48_000, tb),
        has_video: true,
        has_audio: true,
    };
    media.insert(info);
    (media, id)
}

fn make_clip_with_audio(media_id: MediaId, duration_frames: i64) -> Clip {
    let tb = Rational32::new(1, 48_000);
    let frame_flicks = FrameRate::Fps30.frame_flicks(); // 23,520,000 for 30fps
    Clip {
        id: ClipId(1),
        seq: SeqRange::new(SeqTime::ZERO, SeqTime(duration_frames * frame_flicks)),
        content: ClipContent::Media {
            media: media_id,
            source: SourceMap::new(SrcTime::new(0, tb)),
        },
        protected: true,
        audio_gain_db: 0.0,
        audio_fade_in: SeqTime::ZERO,
        audio_fade_out: SeqTime::ZERO,
    }
}

fn make_project(clip: Clip) -> Project {
    Project {
        id: ProjectId(1),
        frame_rate: FrameRate::Fps30,
        tracks: vec![Track {
            id: TrackId(1),
            name: "V1".to_string(),
            kind: TrackKind::Video,
            magnetic: true,
            clips: [(clip.id, clip)].into_iter().collect(),
        }],
        pinned_ranges: vec![],
        source_rules: vec![],
    }
}

#[test]
fn clip_audio_gain_validation_in_range() {
    let (media, media_id) = make_media_with_audio();
    let mut clip = make_clip_with_audio(media_id, 5); // 5 frames = 117,600,000 flicks

    // Valid gain values
    clip.audio_gain_db = -60.0;
    let project = make_project(clip.clone());
    let result = aero_core::model::validate(&project, &media);
    if let Err(e) = &result {
        eprintln!("Validation error for -60dB: {:?}", e);
    }
    assert!(result.is_ok());

    clip.audio_gain_db = 12.0;
    let project = make_project(clip.clone());
    let result = aero_core::model::validate(&project, &media);
    if let Err(e) = &result {
        eprintln!("Validation error for +12dB: {:?}", e);
    }
    assert!(result.is_ok());
}

#[test]
fn clip_audio_gain_validation_out_of_range() {
    let (media, media_id) = make_media_with_audio();
    let mut clip = make_clip_with_audio(media_id, 5); // 5 frames

    // Invalid gain values
    clip.audio_gain_db = -61.0;
    let project = make_project(clip.clone());
    let err = aero_core::model::validate(&project, &media).unwrap_err();
    assert!(matches!(err, ValidationError::GainOutOfRange { .. }));

    clip.audio_gain_db = 13.0;
    let project = make_project(clip.clone());
    let err = aero_core::model::validate(&project, &media).unwrap_err();
    assert!(matches!(err, ValidationError::GainOutOfRange { .. }));
}

#[test]
fn clip_audio_fade_validation_exceeds_half_duration() {
    let (media, media_id) = make_media_with_audio();
    let mut clip = make_clip_with_audio(media_id, 10); // 10 frames

    // Fade exceeds half duration (5 frames = 117,600,000 flicks)
    clip.audio_fade_in = SeqTime(6 * FrameRate::Fps30.frame_flicks());
    let project = make_project(clip.clone());
    let err = aero_core::model::validate(&project, &media).unwrap_err();
    assert!(matches!(
        err,
        ValidationError::FadeExceedsHalfDuration { .. }
    ));
}

#[test]
fn clip_audio_fade_validation_grid_alignment() {
    let (media, media_id) = make_media_with_audio();
    let mut clip = make_clip_with_audio(media_id, 10); // 10 frames

    // Fade not grid-aligned (100 is not a multiple of 14,700)
    clip.audio_fade_in = SeqTime(100);
    let project = make_project(clip.clone());
    let err = aero_core::model::validate(&project, &media).unwrap_err();
    assert!(matches!(err, ValidationError::FadeMisaligned { .. }));
}

#[test]
fn clip_audio_fade_validation_valid() {
    let (media, media_id) = make_media_with_audio();
    let mut clip = make_clip_with_audio(media_id, 10); // 10 frames

    // Valid fade values (grid-aligned to 14,700, within half duration)
    // 2 * 14,700 = 29,400 flicks = ~1.25 frames at 30fps
    clip.audio_fade_in = SeqTime(2 * AUDIO_GRID.sample_flicks());
    clip.audio_fade_out = SeqTime(3 * AUDIO_GRID.sample_flicks());
    let project = make_project(clip.clone());
    assert!(aero_core::model::validate(&project, &media).is_ok());
}

/// Backward compatibility: a Clip JSON without audio fields deserializes with zero defaults.
/// This ensures old project files (saved before gain/fades were added) still load correctly.
#[test]
fn old_clip_json_without_audio_fields_deserializes_with_defaults() {
    // Simulate a v1-era clip JSON that has no audio_gain_db, audio_fade_in, audio_fade_out
    let old_clip_json = r#"{
        "id": "clp_0000000000000001",
        "seq": { "start": 0, "end": 235200000 },
        "content": {
            "type": "media",
            "media": "med_0000000000000001",
            "source": { "anchor": { "ticks": "0", "time_base": { "num": 1, "den": 48000 } }, "offset": { "num": "0", "den": "1" } }
        }
    }"#;

    let clip: Clip = serde_json::from_str(old_clip_json).expect("old clip JSON should deserialize");
    assert_eq!(
        clip.audio_gain_db, 0.0,
        "Default gain should be 0dB (unity)"
    );
    assert_eq!(
        clip.audio_fade_in,
        SeqTime::ZERO,
        "Default fade-in should be ZERO"
    );
    assert_eq!(
        clip.audio_fade_out,
        SeqTime::ZERO,
        "Default fade-out should be ZERO"
    );
}

/// Backward compatibility: a Project JSON without audio fields in clips loads correctly.
#[test]
fn old_project_json_without_audio_fields_deserializes() {
    let old_project_json = r#"{
        "id": "prj_0000000000000001",
        "frame_rate": "30/1",
        "tracks": [{
            "id": "trk_0000000000000001",
            "name": "V1",
            "kind": "video",
            "magnetic": true,
            "clips": {
                "clp_0000000000000001": {
                    "id": "clp_0000000000000001",
                    "seq": { "start": 0, "end": 235200000 },
                    "content": {
                        "type": "media",
                        "media": "med_0000000000000001",
                        "source": { "anchor": { "ticks": "0", "time_base": { "num": 1, "den": 48000 } }, "offset": { "num": "0", "den": "1" } }
                    }
                }
            }
        }],
        "pinned_ranges": [],
        "source_rules": []
    }"#;

    let project: Project =
        serde_json::from_str(old_project_json).expect("old project JSON should deserialize");
    let clip = &project.tracks[0].clips[&ClipId(1)];
    assert_eq!(clip.audio_gain_db, 0.0);
    assert_eq!(clip.audio_fade_in, SeqTime::ZERO);
    assert_eq!(clip.audio_fade_out, SeqTime::ZERO);
}

/// Regression: negative fade-in must be rejected by validate_clip.
#[test]
fn clip_audio_fade_validation_negative_fade_in() {
    let (media, media_id) = make_media_with_audio();
    let mut clip = make_clip_with_audio(media_id, 10);
    clip.audio_fade_in = SeqTime(-14_700);
    let project = make_project(clip.clone());
    let err = aero_core::model::validate(&project, &media).unwrap_err();
    assert!(matches!(err, ValidationError::NegativeFadeIn { .. }));
}

/// Regression: negative fade-out must be rejected by validate_clip.
#[test]
fn clip_audio_fade_validation_negative_fade_out() {
    let (media, media_id) = make_media_with_audio();
    let mut clip = make_clip_with_audio(media_id, 10);
    clip.audio_fade_out = SeqTime(-29_400);
    let project = make_project(clip.clone());
    let err = aero_core::model::validate(&project, &media).unwrap_err();
    assert!(matches!(err, ValidationError::NegativeFadeOut { .. }));
}

/// Regression: NaN gain must be rejected (previously slipped through the abs() > EPSILON guard).
#[test]
fn clip_audio_gain_validation_rejects_nan() {
    let (media, media_id) = make_media_with_audio();
    let mut clip = make_clip_with_audio(media_id, 5);
    clip.audio_gain_db = f64::NAN;
    let project = make_project(clip.clone());
    let err = aero_core::model::validate(&project, &media).unwrap_err();
    assert!(matches!(err, ValidationError::GainOutOfRange { .. }));
}
