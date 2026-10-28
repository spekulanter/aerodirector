//! Tests for per-clip speed control.

#[cfg(test)]
mod tests {
    use crate::command::{Command, compile};
    use crate::ids::{ClipId, MediaId, ProjectId, TrackId};
    use crate::model::{
        Clip, ClipContent, MediaInfo, MediaRegistry, Project,
        default_speed, is_normal_speed, MIN_CLIP_SPEED, MAX_CLIP_SPEED,
    };
    use crate::source::{ExactTime, SourceMap};
    use crate::time::{FrameRate, Rational32, SeqRange, SeqTime, SrcTime};

    fn test_registry() -> MediaRegistry {
        let mut reg = MediaRegistry::default();
        reg.insert(MediaInfo {
            id: MediaId(1),
            time_base: Rational32::new(1, 30),
            available_start: SrcTime { ticks: 0, time_base: Rational32::new(1, 30) },
            available_end: SrcTime { ticks: 300, time_base: Rational32::new(1, 30) },
            has_video: true,
            has_audio: false,
        });
        reg
    }

    fn test_project_with_clip(speed: f64) -> (Project, ClipId) {
        let mut proj = Project::new_mvp(ProjectId(1), FrameRate::Fps30);
        let clip_id = ClipId(1);
        let source = SourceMap::new(SrcTime { ticks: 0, time_base: Rational32::new(1, 30) });
        let clip = Clip {
            id: clip_id,
            seq: SeqRange::from_start_duration(SeqTime::ZERO, SeqTime::from_flicks(705_600_000)).unwrap(),
            content: ClipContent::Media {
                media: MediaId(1),
                source,
            },
            protected: false,
            audio_gain_db: 0.0,
            audio_fade_in: SeqTime::ZERO,
            audio_fade_out: SeqTime::ZERO,
            transition_in_frames: 0,
            color_label: None,
            locked: false,
            speed,
        };
        proj.track_mut(TrackId(1)).unwrap().clips.insert(clip_id, clip);
        (proj, clip_id)
    }

    #[test]
    fn default_speed_is_one() {
        assert_eq!(default_speed(), 1.0);
    }

    #[test]
    fn is_normal_speed_true_for_one() {
        assert!(is_normal_speed(&1.0));
    }

    #[test]
    fn is_normal_speed_false_for_other() {
        assert!(!is_normal_speed(&2.0));
        assert!(!is_normal_speed(&0.5));
    }

    #[test]
    fn speed_constants_are_valid_range() {
        assert!(MIN_CLIP_SPEED > 0.0);
        assert!(MAX_CLIP_SPEED > MIN_CLIP_SPEED);
        assert!(MIN_CLIP_SPEED <= 1.0 && 1.0 <= MAX_CLIP_SPEED);
    }

    #[test]
    fn compute_seq_duration_at_speed_identity() {
        let dur = 705_600_000; // 1 second
        assert_eq!(Clip::compute_seq_duration_at_speed(dur, 1.0), Some(dur));
    }

    #[test]
    fn compute_seq_duration_at_speed_double() {
        let dur = 705_600_000; // 1 second source
        // At 2x, sequence duration should be 0.5 seconds
        let result = Clip::compute_seq_duration_at_speed(dur, 2.0).unwrap();
        assert_eq!(result, 352_800_000); // 0.5 seconds in flicks
    }

    #[test]
    fn compute_seq_duration_at_speed_half() {
        let dur = 705_600_000; // 1 second source
        // At 0.5x, sequence duration should be 2 seconds
        let result = Clip::compute_seq_duration_at_speed(dur, 0.5).unwrap();
        assert_eq!(result, 1_411_200_000); // 2 seconds in flicks
    }

    #[test]
    fn compute_seq_duration_at_speed_zero_returns_none() {
        assert_eq!(Clip::compute_seq_duration_at_speed(100, 0.0), None);
    }

    #[test]
    fn compute_seq_duration_at_speed_negative_returns_none() {
        assert_eq!(Clip::compute_seq_duration_at_speed(100, -1.0), None);
    }

    #[test]
    fn serialization_default_speed_omitted() {
        let (proj, _) = test_project_with_clip(1.0);
        let json = serde_json::to_string(&proj).unwrap();
        assert!(!json.contains("\"speed\""), "speed:1.0 should be omitted from serialized form");
    }

    #[test]
    fn serialization_non_default_speed_included() {
        let (proj, _) = test_project_with_clip(2.0);
        let json = serde_json::to_string(&proj).unwrap();
        assert!(json.contains("\"speed\":2.0"), "non-default speed should be in serialized form");
    }

    #[test]
    fn deserialization_missing_speed_defaults_to_one() {
        let json = r#"{
            "id": "prj_0000000000000001",
            "frame_rate": "30/1",
            "tracks": [
                {"id": "trk_0000000000000001", "name": "V1", "kind": "video", "magnetic": true, "clips": {
                    "clp_0000000000000001": {
                        "id": "clp_0000000000000001",
                        "seq": {"start": 0, "end": 705600000},
                        "content": {"type": "title", "text": "test"},
                        "protected": false
                    }
                }}
            ]
        }"#;
        let proj: Project = serde_json::from_str(json).unwrap();
        let clip = proj.find_clip(ClipId(1)).unwrap().1;
        assert_eq!(clip.speed, 1.0, "missing speed field defaults to 1.0");
    }

    #[test]
    fn set_clip_speed_command_name() {
        let cmd = Command::SetClipSpeed {
            clip: ClipId(1),
            speed: 2.0,
        };
        assert_eq!(cmd.name(), "set_clip_speed");
    }

    #[test]
    fn set_clip_speed_compiles_and_adjusts_duration() {
        let (proj, clip_id) = test_project_with_clip(1.0);
        let reg = test_registry();
        let old_dur = proj.find_clip(clip_id).unwrap().1.duration();

        let cmd = Command::SetClipSpeed { clip: clip_id, speed: 2.0 };
        let ops = compile(&cmd, &proj, &reg).unwrap();
        assert!(!ops.ops.is_empty());

        // Apply ops to get new state
        let mut new_proj = proj.clone();
        for op in &ops.ops {
            op.apply(&mut new_proj).unwrap();
        }
        let new_clip = new_proj.find_clip(clip_id).unwrap().1;
        assert_eq!(new_clip.speed, 2.0);
        // At 2x, duration should be halved
        assert_eq!(new_clip.duration().0, old_dur.0 / 2);
    }

    #[test]
    fn set_clip_speed_out_of_range_rejected() {
        let (proj, clip_id) = test_project_with_clip(1.0);
        let reg = test_registry();

        let cmd = Command::SetClipSpeed { clip: clip_id, speed: 0.1 };
        let err = compile(&cmd, &proj, &reg).unwrap_err();
        assert!(matches!(err, crate::command::CommandError::InvalidSpeed { .. }));

        let cmd = Command::SetClipSpeed { clip: clip_id, speed: 10.0 };
        let err = compile(&cmd, &proj, &reg).unwrap_err();
        assert!(matches!(err, crate::command::CommandError::InvalidSpeed { .. }));
    }

    #[test]
    fn set_clip_speed_same_value_is_no_change() {
        let (proj, clip_id) = test_project_with_clip(1.0);
        let reg = test_registry();

        let cmd = Command::SetClipSpeed { clip: clip_id, speed: 1.0 };
        let err = compile(&cmd, &proj, &reg).unwrap_err();
        assert!(matches!(err, crate::command::CommandError::NoChange));
    }

    #[test]
    fn set_clip_speed_undo_via_inverse() {
        let (proj, clip_id) = test_project_with_clip(1.0);
        let reg = test_registry();

        let cmd = Command::SetClipSpeed { clip: clip_id, speed: 2.0 };
        let ops = compile(&cmd, &proj, &reg).unwrap();

        // Apply forward
        let mut new_proj = proj.clone();
        for op in &ops.ops {
            op.apply(&mut new_proj).unwrap();
        }
        assert_eq!(new_proj.find_clip(clip_id).unwrap().1.speed, 2.0);

        // Apply inverse (undo)
        for op in ops.ops.iter().rev() {
            let inv = op.inverse();
            inv.apply(&mut new_proj).unwrap();
        }
        assert_eq!(new_proj.find_clip(clip_id).unwrap().1.speed, 1.0);
    }

    #[test]
    fn speed_boundary_values_accepted() {
        let (proj, clip_id) = test_project_with_clip(1.0);
        let reg = test_registry();

        // Min boundary (0.25x with 1s source = 4s result, frame-aligned)
        let cmd = Command::SetClipSpeed { clip: clip_id, speed: MIN_CLIP_SPEED };
        assert!(compile(&cmd, &proj, &reg).is_ok());

        // Max boundary — use a duration that produces frame-aligned results at 8x
        // 8 seconds at 30fps = 240 frames. At 8x speed = 1 second = 30 frames (aligned).
        let mut proj2 = Project::new_mvp(ProjectId(1), FrameRate::Fps30);
        let source = SourceMap::new(SrcTime { ticks: 0, time_base: Rational32::new(1, 30) });
        let eight_sec_dur = SeqTime::from_flicks(8 * 705_600_000);
        let clip = Clip {
            id: clip_id,
            seq: SeqRange::from_start_duration(SeqTime::ZERO, eight_sec_dur).unwrap(),
            content: ClipContent::Media {
                media: MediaId(1),
                source,
            },
            protected: false,
            audio_gain_db: 0.0,
            audio_fade_in: SeqTime::ZERO,
            audio_fade_out: SeqTime::ZERO,
            transition_in_frames: 0,
            color_label: None,
            locked: false,
            speed: 1.0,
        };
        proj2.track_mut(TrackId(1)).unwrap().clips.insert(clip_id, clip);
        let mut reg2 = MediaRegistry::default();
        reg2.insert(MediaInfo {
            id: MediaId(1),
            time_base: Rational32::new(1, 30),
            available_start: SrcTime { ticks: 0, time_base: Rational32::new(1, 30) },
            available_end: SrcTime { ticks: 240, time_base: Rational32::new(1, 30) },
            has_video: true,
            has_audio: false,
        });
        let cmd = Command::SetClipSpeed { clip: clip_id, speed: MAX_CLIP_SPEED };
        let result = compile(&cmd, &proj2, &reg2);
        assert!(result.is_ok(), "max speed should compile, got: {:?}", result.err());
    }
}
