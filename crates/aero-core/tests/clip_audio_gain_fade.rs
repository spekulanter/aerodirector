//! Per-clip audio gain and fade validation tests.

use aero_core::command::{Command, Edge};
use aero_core::history::Branch;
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
    }
}

fn make_project(clip: Clip) -> Project {
    make_project_with_magnetic(clip, true)
}

fn make_project_with_magnetic(clip: Clip, magnetic: bool) -> Project {
    Project {
        id: ProjectId(1),
        frame_rate: FrameRate::Fps30,
        tracks: vec![Track {
            id: TrackId(1),
            name: "V1".to_string(),
            kind: TrackKind::Video,
            magnetic,
            clips: [(clip.id, clip)].into_iter().collect(),
        }],
        pinned_ranges: vec![],
        source_rules: vec![],
        background_music: None,
        sounds: Vec::new(),
        graphics: Vec::new(),
        look: aero_core::model::CreativeLook::None,
        adjust: Default::default(),
        finish: Default::default(),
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

/// Audio validation is unconditional — even a clip whose media has no audio
/// must have valid audio fields. This prevents corrupt data from bypassing
/// validation on non-audio clips.
#[test]
fn audio_validation_is_unconditional_for_non_audio_clips() {
    // Create media WITHOUT audio
    let mut media = MediaRegistry::default();
    let id = MediaId(1);
    let tb = Rational32::new(1, 48_000);
    let info = MediaInfo {
        id,
        time_base: tb,
        available_start: SrcTime::new(0, tb),
        available_end: SrcTime::new(10 * 48_000, tb),
        has_video: true,
        has_audio: false, // no audio
    };
    media.insert(info);

    let clip = Clip {
        id: ClipId(1),
        seq: SeqRange::new(SeqTime::ZERO, SeqTime(5 * FrameRate::Fps30.frame_flicks())),
        content: ClipContent::Media {
            media: id,
            source: SourceMap::new(SrcTime::new(0, tb)),
        },
        protected: true,
        muted: false,
        audio_gain_db: 99.0, // invalid: out of range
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
    let project = make_project(clip);
    let err = aero_core::model::validate(&project, &media).unwrap_err();
    assert!(
        matches!(err, ValidationError::GainOutOfRange { .. }),
        "Non-audio media clip with invalid gain should fail validation"
    );
}

// ─── Split / Trim / Ripple / Undo semantics ───────────────────────────────

fn make_branch_with_gain_and_fades(
    media_id: MediaId,
    duration_frames: i64,
    gain: f64,
    fade_in_flicks: i64,
    fade_out_flicks: i64,
) -> (Branch, MediaRegistry) {
    let (media, _) = make_media_with_audio();
    let tb = Rational32::new(1, 48_000);
    let frame_flicks = FrameRate::Fps30.frame_flicks();
    let clip = Clip {
        id: ClipId(1),
        seq: SeqRange::new(SeqTime::ZERO, SeqTime(duration_frames * frame_flicks)),
        content: ClipContent::Media {
            media: media_id,
            source: SourceMap::new(SrcTime::new(0, tb)),
        },
        protected: true,
        muted: false,
        audio_gain_db: gain,
        audio_fade_in: SeqTime(fade_in_flicks),
        audio_fade_out: SeqTime(fade_out_flicks),
        transition_in_frames: 0,
        transition_kind: aero_core::model::TransitionKind::Fade,
        look: Default::default(),
        ramp: Default::default(),
        motion: Default::default(),
        effect: Default::default(),
        effect_range: None,
        adjust: Default::default(),
    };
    let project = make_project(clip);
    let branch = Branch::new(project, &media).unwrap();
    (branch, media)
}

/// SplitClip: left keeps fade_in, clears fade_out; right keeps fade_out, clears fade_in.
/// Both halves keep the gain. The cut point is an internal boundary with no fade.
#[test]
fn split_clears_internal_fades_keeps_external() {
    let (_media, media_id) = make_media_with_audio();
    let grid = AUDIO_GRID.sample_flicks();
    // 10 frames, gain -6dB, fade_in = 2*grid, fade_out = 3*grid
    let (mut branch, media_reg) =
        make_branch_with_gain_and_fades(media_id, 10, -6.0, 2 * grid, 3 * grid);

    let frame_flicks = FrameRate::Fps30.frame_flicks();
    let split_at = SeqTime(5 * frame_flicks); // middle

    branch
        .execute(
            Command::SplitClip {
                clip: ClipId(1),
                at: split_at,
                new_clip_id: ClipId(2),
            },
            &media_reg,
        )
        .unwrap();

    let project = branch.project();
    let left = &project.tracks[0].clips[&ClipId(1)];
    let right = &project.tracks[0].clips[&ClipId(2)];

    // Left: keeps gain and fade_in, clears fade_out
    assert_eq!(left.audio_gain_db, -6.0, "left keeps gain");
    assert_eq!(left.audio_fade_in.0, 2 * grid, "left keeps fade_in");
    assert_eq!(
        left.audio_fade_out.0, 0,
        "left clears fade_out at internal boundary"
    );

    // Right: keeps gain and fade_out, clears fade_in
    assert_eq!(right.audio_gain_db, -6.0, "right keeps gain");
    assert_eq!(
        right.audio_fade_in.0, 0,
        "right clears fade_in at internal boundary"
    );
    assert_eq!(right.audio_fade_out.0, 3 * grid, "right keeps fade_out");
}

/// TrimClip shortening a clip clamps fades that exceed the new half-duration.
#[test]
fn trim_clamps_fades_to_half_duration() {
    let (_media, media_id) = make_media_with_audio();
    let grid = AUDIO_GRID.sample_flicks();
    // 10 frames at 30fps. Half-duration = 5 frames = 117,600,000 flicks.
    // Max aligned fade = 8000 * grid = 117,600,000 (exactly half).
    // Set fades to this maximum valid value.
    let max_valid_fade = 8000 * grid;
    let (mut branch, media_reg) =
        make_branch_with_gain_and_fades(media_id, 10, 0.0, max_valid_fade, max_valid_fade);

    let frame_flicks = FrameRate::Fps30.frame_flicks();
    // Trim Out by -5 frames (shorten from 10 to 5 frames)
    branch
        .execute(
            Command::TrimClip {
                clip: ClipId(1),
                edge: Edge::Out,
                delta: SeqTime(-5 * frame_flicks),
            },
            &media_reg,
        )
        .unwrap();

    let clip = &branch.project().tracks[0].clips[&ClipId(1)];
    let half_dur = clip.seq.saturating_duration().0 / 2;
    let max_aligned = (half_dur / grid) * grid;

    // After trim to 5 frames:
    // Trim-relative: fade_out was 8000*grid (= 5 frames = the removed amount),
    // so it reduces to 0. fade_in was 8000*grid but the half-duration cap
    // brings it to max_aligned.
    assert_eq!(
        clip.audio_fade_out.0, 0,
        "fade_out should be 0 (entirely within removed 5 frames)"
    );
    assert!(
        clip.audio_fade_in.0 <= max_aligned,
        "fade_in ({}) should be capped to half-duration grid ({})",
        clip.audio_fade_in.0,
        max_aligned
    );
}

/// Ripple-delete shortening a clip clamps fades.
#[test]
fn ripple_delete_clamps_fades_on_shortened_clip() {
    let (_media, media_id) = make_media_with_audio();
    let grid = AUDIO_GRID.sample_flicks();
    let frame_flicks = FrameRate::Fps30.frame_flicks();

    // Create a 10-frame clip with maximum valid fades
    let max_valid_fade = 8000 * grid;
    let (mut branch, media_reg) =
        make_branch_with_gain_and_fades(media_id, 10, 0.0, max_valid_fade, max_valid_fade);

    // Ripple-delete the last 5 frames (frames 5-10)
    let range = SeqRange::new(SeqTime(5 * frame_flicks), SeqTime(10 * frame_flicks));
    branch
        .execute(
            Command::RippleDelete {
                track: TrackId(1),
                range,
            },
            &media_reg,
        )
        .unwrap();

    let clip = &branch.project().tracks[0].clips[&ClipId(1)];
    let half_dur = clip.seq.saturating_duration().0 / 2;
    let max_aligned = (half_dur / grid) * grid;

    assert!(
        clip.audio_fade_in.0 <= max_aligned,
        "fade_in should be clamped after ripple-delete"
    );
    assert!(
        clip.audio_fade_out.0 <= max_aligned,
        "fade_out should be clamped after ripple-delete"
    );
}

/// Undo restores the original audio fields exactly.
#[test]
fn undo_restores_audio_fieldsexactly() {
    let (_media, media_id) = make_media_with_audio();
    let grid = AUDIO_GRID.sample_flicks();
    let (mut branch, media_reg) =
        make_branch_with_gain_and_fades(media_id, 10, -6.0, 2 * grid, 3 * grid);

    // Set gain to +3dB
    branch
        .execute(
            Command::SetAudioGain {
                clip: ClipId(1),
                gain_db: 3.0,
            },
            &media_reg,
        )
        .unwrap();

    let clip_after = branch.project().tracks[0].clips[&ClipId(1)].clone();
    assert_eq!(clip_after.audio_gain_db, 3.0);

    // Undo should restore -6dB
    branch.undo(&media_reg).unwrap();
    let clip_restored = &branch.project().tracks[0].clips[&ClipId(1)];
    assert_eq!(
        clip_restored.audio_gain_db, -6.0,
        "undo restores original gain"
    );
    assert_eq!(
        clip_restored.audio_fade_in.0,
        2 * grid,
        "undo preserves fade_in"
    );
    assert_eq!(
        clip_restored.audio_fade_out.0,
        3 * grid,
        "undo preserves fade_out"
    );

    // Redo should reapply +3dB
    branch.redo(&media_reg).unwrap();
    let clip_redone = &branch.project().tracks[0].clips[&ClipId(1)];
    assert_eq!(clip_redone.audio_gain_db, 3.0, "redo reapplies gain");
}

/// Undo after split restores the original clip with its fades intact.
#[test]
fn undo_after_split_restores_original_fades() {
    let (_media, media_id) = make_media_with_audio();
    let grid = AUDIO_GRID.sample_flicks();
    let frame_flicks = FrameRate::Fps30.frame_flicks();
    let (mut branch, media_reg) =
        make_branch_with_gain_and_fades(media_id, 10, -6.0, 2 * grid, 3 * grid);

    // Split at frame 5
    branch
        .execute(
            Command::SplitClip {
                clip: ClipId(1),
                at: SeqTime(5 * frame_flicks),
                new_clip_id: ClipId(2),
            },
            &media_reg,
        )
        .unwrap();

    // Should have 2 clips now
    assert_eq!(branch.project().tracks[0].clips.len(), 2);

    // Undo the split
    branch.undo(&media_reg).unwrap();

    // Should be back to 1 clip with original fades
    assert_eq!(branch.project().tracks[0].clips.len(), 1);
    let clip = &branch.project().tracks[0].clips[&ClipId(1)];
    assert_eq!(clip.audio_gain_db, -6.0);
    assert_eq!(clip.audio_fade_in.0, 2 * grid);
    assert_eq!(clip.audio_fade_out.0, 3 * grid);
}

/// Split inside a retained fade: the fade is clamped to the new segment extent.
#[test]
fn split_inside_fade_clamps_to_segment() {
    let (_media, media_id) = make_media_with_audio();
    let grid = AUDIO_GRID.sample_flicks();
    let frame_flicks = FrameRate::Fps30.frame_flicks();

    // 10 frames, fade_in = 4 frames (extends past split at frame 3,
    // but within half-duration of 5 frames)
    let fade_in_4 = SeqTime((4 * frame_flicks / grid) * grid);

    let tb = Rational32::new(1, 48_000);
    let clip = Clip {
        id: ClipId(1),
        seq: SeqRange::new(SeqTime::ZERO, SeqTime(10 * frame_flicks)),
        content: ClipContent::Media {
            media: media_id,
            source: SourceMap::new(SrcTime::new(0, tb)),
        },
        protected: true,
        muted: false,
        audio_gain_db: -3.0,
        audio_fade_in: fade_in_4,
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
    let project = make_project(clip);
    let (media_reg, _) = make_media_with_audio();
    let mut branch = Branch::new(project, &media_reg).unwrap();

    // Split at frame 3 (inside the 4-frame fade_in)
    branch
        .execute(
            Command::SplitClip {
                clip: ClipId(1),
                at: SeqTime(3 * frame_flicks),
                new_clip_id: ClipId(2),
            },
            &media_reg,
        )
        .unwrap();

    let left = &branch.project().tracks[0].clips[&ClipId(1)];
    let right = &branch.project().tracks[0].clips[&ClipId(2)];
    let left_half = (3 * frame_flicks) / 2;
    let max_left_fade = (left_half / grid) * grid;

    // Left: fade_in clamped to half-duration (3 frames / 2 = 1.5 frames, grid-aligned)
    assert_eq!(
        left.audio_fade_in.0, max_left_fade,
        "fade_in clamped to half-duration of left segment"
    );
    assert_eq!(
        left.audio_fade_out.0, 0,
        "fade_out cleared at internal boundary"
    );

    // Right: no fade_in (cut is not a real start), no fade_out (original had none)
    assert_eq!(right.audio_fade_in.0, 0);
    assert_eq!(right.audio_fade_out.0, 0);
    assert_eq!(right.audio_gain_db, -3.0, "right keeps gain");
}

/// Trim from Out edge reduces fade_out by the removed duration.
#[test]
fn trim_out_reduces_fade_out() {
    let (_media, media_id) = make_media_with_audio();
    let grid = AUDIO_GRID.sample_flicks();
    let frame_flicks = FrameRate::Fps30.frame_flicks();

    let fade_out_3 = SeqTime((3 * frame_flicks / grid) * grid);
    let (mut branch, media_reg) =
        make_branch_with_gain_and_fades(media_id, 10, 0.0, 0, fade_out_3.0);

    // Trim Out by -2 frames
    branch
        .execute(
            Command::TrimClip {
                clip: ClipId(1),
                edge: Edge::Out,
                delta: SeqTime(-2 * frame_flicks),
            },
            &media_reg,
        )
        .unwrap();

    let clip = &branch.project().tracks[0].clips[&ClipId(1)];
    let expected = fade_out_3.0 - 2 * frame_flicks;
    let expected_aligned = (expected / grid) * grid;

    assert_eq!(
        clip.audio_fade_out.0, expected_aligned,
        "fade_out reduced by 2 frames (trim from Out edge)"
    );
}

/// Undo after trim restores original fades exactly.
#[test]
fn undo_after_trim_restores_fades() {
    let (_media, media_id) = make_media_with_audio();
    let grid = AUDIO_GRID.sample_flicks();
    let frame_flicks = FrameRate::Fps30.frame_flicks();

    let fade_in_3 = SeqTime((3 * frame_flicks / grid) * grid);
    let fade_out_2 = SeqTime((2 * frame_flicks / grid) * grid);
    let (mut branch, media_reg) =
        make_branch_with_gain_and_fades(media_id, 10, -6.0, fade_in_3.0, fade_out_2.0);

    // Trim Out by -2 frames
    branch
        .execute(
            Command::TrimClip {
                clip: ClipId(1),
                edge: Edge::Out,
                delta: SeqTime(-2 * frame_flicks),
            },
            &media_reg,
        )
        .unwrap();

    // Undo restores original fades
    branch.undo(&media_reg).unwrap();
    let clip = &branch.project().tracks[0].clips[&ClipId(1)];
    assert_eq!(clip.audio_gain_db, -6.0);
    assert_eq!(clip.audio_fade_in.0, fade_in_3.0, "undo restores fade_in");
    assert_eq!(
        clip.audio_fade_out.0, fade_out_2.0,
        "undo restores fade_out"
    );

    // Redo reapplies trim with adjusted fades
    branch.redo(&media_reg).unwrap();
    let clip2 = &branch.project().tracks[0].clips[&ClipId(1)];
    assert_eq!(clip2.audio_fade_out.0, 0, "redo: fade_out reduced to 0");
}

// ─── Magnetic vs non-magnetic TrimClip Edge::In fade semantics ─────────────

fn make_branch_non_magnetic(
    media_id: MediaId,
    duration_frames: i64,
    gain: f64,
    fade_in_flicks: i64,
    fade_out_flicks: i64,
) -> (Branch, MediaRegistry) {
    let (media, _) = make_media_with_audio();
    let tb = Rational32::new(1, 48_000);
    let frame_flicks = FrameRate::Fps30.frame_flicks();
    let clip = Clip {
        id: ClipId(1),
        seq: SeqRange::new(SeqTime::ZERO, SeqTime(duration_frames * frame_flicks)),
        content: ClipContent::Media {
            media: media_id,
            source: SourceMap::new(SrcTime::new(0, tb)),
        },
        protected: true,
        muted: false,
        audio_gain_db: gain,
        audio_fade_in: SeqTime(fade_in_flicks),
        audio_fade_out: SeqTime(fade_out_flicks),
        transition_in_frames: 0,
        transition_kind: aero_core::model::TransitionKind::Fade,
        look: Default::default(),
        ramp: Default::default(),
        motion: Default::default(),
        effect: Default::default(),
        effect_range: None,
        adjust: Default::default(),
    };
    let project = make_project_with_magnetic(clip, false);
    let branch = Branch::new(project, &media).unwrap();
    (branch, media)
}

/// Non-magnetic track, Edge::In, shortening: the start moves right, so
/// fade_in (at the In edge) is reduced by the removed duration.
/// fade_out is unaffected (the Out edge didn't move).
#[test]
fn trim_in_nonmagnetic_reduces_fade_in() {
    let (_media, media_id) = make_media_with_audio();
    let grid = AUDIO_GRID.sample_flicks();
    let frame_flicks = FrameRate::Fps30.frame_flicks();

    // 10 frames, fade_in = 3 frames, fade_out = 2 frames
    let fade_in_3 = SeqTime((3 * frame_flicks / grid) * grid);
    let fade_out_2 = SeqTime((2 * frame_flicks / grid) * grid);
    let (mut branch, media_reg) =
        make_branch_non_magnetic(media_id, 10, 0.0, fade_in_3.0, fade_out_2.0);

    // Trim In by +2 frames (shorten from start on non-magnetic track)
    branch
        .execute(
            Command::TrimClip {
                clip: ClipId(1),
                edge: Edge::In,
                delta: SeqTime(2 * frame_flicks),
            },
            &media_reg,
        )
        .unwrap();

    let clip = &branch.project().tracks[0].clips[&ClipId(1)];

    // fade_in reduced by 2 frames (the In edge moved right into the fade)
    let expected_fade_in = fade_in_3.0 - 2 * frame_flicks;
    let expected_aligned = (expected_fade_in / grid) * grid;
    assert_eq!(
        clip.audio_fade_in.0, expected_aligned,
        "non-magnetic Edge::In: fade_in reduced by removed duration"
    );

    // fade_out unchanged (Out edge didn't move)
    assert_eq!(
        clip.audio_fade_out.0, fade_out_2.0,
        "non-magnetic Edge::In: fade_out unchanged"
    );
}

/// Magnetic track, Edge::In, shortening: Edge::In always trims the media
/// in-point (start), so fade_in is reduced regardless of magnetic packing.
/// fade_out is preserved (the Out edge fade is unaffected).
#[test]
fn trim_in_magnetic_reduces_fade_in() {
    let (_media, media_id) = make_media_with_audio();
    let grid = AUDIO_GRID.sample_flicks();
    let frame_flicks = FrameRate::Fps30.frame_flicks();

    // 10 frames, fade_in = 3 frames, fade_out = 4 frames (distinct values)
    let fade_in_3 = SeqTime((3 * frame_flicks / grid) * grid);
    let fade_out_4 = SeqTime((4 * frame_flicks / grid) * grid);
    let (mut branch, media_reg) =
        make_branch_with_gain_and_fades(media_id, 10, 0.0, fade_in_3.0, fade_out_4.0);

    // Trim In by +2 frames (shorten from In edge on magnetic track)
    branch
        .execute(
            Command::TrimClip {
                clip: ClipId(1),
                edge: Edge::In,
                delta: SeqTime(2 * frame_flicks),
            },
            &media_reg,
        )
        .unwrap();

    let clip = &branch.project().tracks[0].clips[&ClipId(1)];

    // fade_in reduced by 2 frames (Edge::In always trims the media start)
    let expected_fade_in = fade_in_3.0 - 2 * frame_flicks;
    let expected_aligned = (expected_fade_in / grid) * grid;
    assert_eq!(
        clip.audio_fade_in.0, expected_aligned,
        "magnetic Edge::In: fade_in reduced by removed duration"
    );

    // fade_out preserved (Out edge fade is unaffected by In trim)
    assert_eq!(
        clip.audio_fade_out.0, fade_out_4.0,
        "magnetic Edge::In: fade_out preserved"
    );
}

/// Undo/redo round-trip for Edge::In trim restores both fades exactly.
#[test]
fn undo_redo_trim_in_restores_both_fades() {
    let (_media, media_id) = make_media_with_audio();
    let grid = AUDIO_GRID.sample_flicks();
    let frame_flicks = FrameRate::Fps30.frame_flicks();

    let fade_in_2 = SeqTime((2 * frame_flicks / grid) * grid);
    let fade_out_3 = SeqTime((3 * frame_flicks / grid) * grid);
    let (mut branch, media_reg) =
        make_branch_with_gain_and_fades(media_id, 10, -3.0, fade_in_2.0, fade_out_3.0);

    // Trim In by +1 frame
    branch
        .execute(
            Command::TrimClip {
                clip: ClipId(1),
                edge: Edge::In,
                delta: SeqTime(frame_flicks),
            },
            &media_reg,
        )
        .unwrap();

    // After trim: fade_in reduced, fade_out preserved
    let clip_after = &branch.project().tracks[0].clips[&ClipId(1)];
    assert!(
        clip_after.audio_fade_in.0 < fade_in_2.0,
        "trim: fade_in reduced"
    );
    assert_eq!(
        clip_after.audio_fade_out.0, fade_out_3.0,
        "trim: fade_out preserved"
    );

    // Undo restores both fades exactly
    branch.undo(&media_reg).unwrap();
    let clip = &branch.project().tracks[0].clips[&ClipId(1)];
    assert_eq!(clip.audio_gain_db, -3.0);
    assert_eq!(clip.audio_fade_in.0, fade_in_2.0, "undo restores fade_in");
    assert_eq!(
        clip.audio_fade_out.0, fade_out_3.0,
        "undo restores fade_out"
    );

    // Redo reapplies: fade_in reduced again, fade_out still preserved
    branch.redo(&media_reg).unwrap();
    let clip2 = &branch.project().tracks[0].clips[&ClipId(1)];
    assert!(clip2.audio_fade_in.0 < fade_in_2.0, "redo: fade_in reduced");
    assert_eq!(
        clip2.audio_fade_out.0, fade_out_3.0,
        "redo: fade_out preserved"
    );
}
