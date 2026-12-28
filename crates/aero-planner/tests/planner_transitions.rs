//! Tests for planner transition behavior (Cinematic vs Highlight styles).

use aero_api::MediaDescriptor;
use aero_core::ids::{ClipId, MediaId};
use aero_core::time::{FrameRate, SrcTime};
use aero_planner::{BookendFade, PlanRequest, Style, plan};

const RATE: FrameRate = FrameRate::Fps29_97;

fn descriptor() -> MediaDescriptor {
    MediaDescriptor {
        id: MediaId(1),
        original_path: "/tmp/test.mp4".into(),
        proxy_path: None,
        frame_rate: aero_core::time::Rational32::new(30_000, 1001),
        time_base: aero_core::time::Rational32::new(1, 30_000),
        frame_count: 900,
        duration: SrcTime::new(900_000, aero_core::time::Rational32::new(1, 30_000)),
        resolution: aero_api::Resolution {
            width: 1920,
            height: 1080,
        },
        has_audio: false,
        dji_summary: None,
        filmed_on: None,
        srt_path: None,
        role: Default::default(),
    }
}

fn report() -> (MediaId, aero_analysis::AnalysisReport) {
    (
        MediaId(1),
        aero_analysis::AnalysisReport {
            shots: Vec::new(),
            version: aero_analysis::REPORT_VERSION,
            frame_rate: aero_analysis::FrameRate {
                num: 30_000,
                den: 1001,
            },
            frame_count: 900,
            samples: vec![],
            candidates: vec![
                aero_analysis::Candidate {
                    source_in_frame: 0,
                    source_out_frame: 90,
                    score: 100,
                    reasons: vec!["good".into()],
                },
                aero_analysis::Candidate {
                    source_in_frame: 100,
                    source_out_frame: 190,
                    score: 90,
                    reasons: vec!["ok".into()],
                },
                aero_analysis::Candidate {
                    source_in_frame: 200,
                    source_out_frame: 290,
                    score: 80,
                    reasons: vec!["fine".into()],
                },
            ],
        },
    )
}

#[test]
fn cinematic_style_sets_24_frame_transitions() {
    let request = PlanRequest {
        style: Style::Cinematic,
        target_seconds: 6,
        sequence_rate: RATE,
        first_clip_id: ClipId(1),
        bookend_fade: BookendFade::Normal,
    };

    let media = vec![descriptor()];
    let (media_id, report) = report();
    let reports = vec![(media_id, report)];

    let plan = plan(&request, &media, &reports).unwrap();

    // Should have multiple clips
    assert!(
        plan.clips.len() >= 2,
        "Expected at least 2 clips, got {}",
        plan.clips.len()
    );

    // First clip should have no transition
    assert_eq!(plan.clips[0].transition_in_frames, 0);

    // Subsequent clips should have 24-frame transitions
    for clip in plan.clips.iter().skip(1) {
        assert_eq!(clip.transition_in_frames, 24);
    }
}

#[test]
fn highlight_style_uses_hard_cuts() {
    let request = PlanRequest {
        style: Style::Highlight,
        target_seconds: 3,
        sequence_rate: RATE,
        first_clip_id: ClipId(1),
        bookend_fade: BookendFade::Normal,
    };

    let media = vec![descriptor()];
    let (media_id, report) = report();
    let reports = vec![(media_id, report)];

    let plan = plan(&request, &media, &reports).unwrap();

    // All clips should have 0 transition (hard cuts)
    for clip in &plan.clips {
        assert_eq!(clip.transition_in_frames, 0);
    }
}

#[test]
fn plan_requests_include_set_transition_commands() {
    let request = PlanRequest {
        style: Style::Cinematic,
        target_seconds: 3,
        sequence_rate: RATE,
        first_clip_id: ClipId(1),
        bookend_fade: BookendFade::Normal,
    };

    let media = vec![descriptor()];
    let (media_id, report) = report();
    let reports = vec![(media_id, report)];

    let plan = plan(&request, &media, &reports).unwrap();
    let requests = plan.requests().unwrap();

    // Count SetTransition commands
    let transition_count = requests
        .iter()
        .filter(|r| matches!(r, aero_api::EditRequest::SetTransition { .. }))
        .count();

    // Should have one SetTransition per clip except the first
    assert_eq!(transition_count, plan.clips.len() - 1);
}
