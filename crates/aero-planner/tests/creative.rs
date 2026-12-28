use aero_analysis::{AnalysisReport, Candidate, REPORT_VERSION};
use aero_api::{MediaDescriptor, ProjectSession, Resolution};
use aero_core::{
    history::Rev,
    ids::{ClipId, MediaId, ProjectId},
    time::{FrameRate, Rational32, SrcTime},
};
use aero_planner::{CreativePlan, CreativeRequest, Recipe, apply_creative_plan, plan_creative};
use aero_render::{OutputResolution, RenderGraph};

const HD: Resolution = Resolution {
    width: 1920,
    height: 1080,
};

/// One time-base tick per source frame.
fn media(id: u64, (num, den): (i32, i32), frames: u64) -> MediaDescriptor {
    MediaDescriptor {
        id: MediaId(id),
        original_path: "original.mp4".into(),
        proxy_path: None,
        frame_rate: Rational32::new(num, den),
        time_base: Rational32::new(den, num),
        frame_count: frames,
        duration: SrcTime::new(frames as i64, Rational32::new(den, num)),
        resolution: Resolution {
            width: 3840,
            height: 2160,
        },
        has_audio: false,
        dji_summary: None,
        filmed_on: None,
        srt_path: None,
        role: Default::default(),
    }
}

fn report(rate: (u32, u32), frames: u64, windows: &[(u64, u64, u16)]) -> AnalysisReport {
    AnalysisReport {
        shots: Vec::new(),
        version: REPORT_VERSION,
        frame_rate: aero_analysis::FrameRate::new(rate.0, rate.1).unwrap(),
        frame_count: frames,
        samples: vec![],
        candidates: windows
            .iter()
            .map(|&(source_in_frame, source_out_frame, score)| Candidate {
                source_in_frame,
                source_out_frame,
                score,
                reasons: vec!["consistently sharp".into()],
            })
            .collect(),
    }
}

/// `count` disjoint windows of `len` frames with distinct descending scores.
fn windows(count: u64, len: u64) -> Vec<(u64, u64, u16)> {
    (0..count)
        .map(|k| (k * len, (k + 1) * len, 900 - k as u16))
        .collect()
}

fn session(rate: FrameRate, media: &[MediaDescriptor]) -> ProjectSession {
    let mut s = ProjectSession::new(ProjectId(1), rate, HD);
    for m in media {
        s.register_media(m.clone()).unwrap();
    }
    s
}

fn creative(seed: u64, seconds: u32, recipe: Option<Recipe>) -> CreativeRequest {
    CreativeRequest {
        seed,
        target_seconds: seconds,
        sequence_rate: FrameRate::Fps30,
        first_clip_id: ClipId(1),
        recipe,
    }
}

fn fixtures() -> (Vec<MediaDescriptor>, Vec<(MediaId, AnalysisReport)>) {
    let media = vec![
        media(1, (30, 1), 3000),
        media(2, (30, 1), 3000),
        media(3, (30, 1), 3000),
    ];
    let reports = (1..=3)
        .map(|id| (MediaId(id), report((30, 1), 3000, &windows(12, 240))))
        .collect();
    (media, reports)
}

fn signature(p: &CreativePlan) -> Vec<(u64, u64, u64, u64)> {
    p.clips
        .iter()
        .map(|c| {
            (
                c.media_id.0,
                c.source_in_frame,
                c.sequence_frames,
                c.transition_in_frames,
            )
        })
        .collect()
}

#[test]
fn same_seed_same_film_and_other_seeds_differ() {
    let (media, reports) = fixtures();
    let a = plan_creative(&creative(11, 60, None), &media, &reports).unwrap();
    let b = plan_creative(&creative(11, 60, None), &media, &reports).unwrap();
    assert_eq!(a, b);
    let distinct: std::collections::BTreeSet<_> = (0..12)
        .map(|seed| signature(&plan_creative(&creative(seed, 60, None), &media, &reports).unwrap()))
        .collect();
    assert!(
        distinct.len() >= 10,
        "seeds should give different films, got {}",
        distinct.len()
    );
}

#[test]
fn every_recipe_fills_the_target_without_overlapping_shots() {
    let (media, reports) = fixtures();
    for recipe in Recipe::ALL {
        let p = plan_creative(&creative(5, 60, Some(recipe)), &media, &reports).unwrap();
        assert_eq!(p.recipe, recipe);
        assert!(p.achieved_frames <= p.target_frames);
        assert!(
            p.achieved_frames * 100 >= p.target_frames * 90,
            "{recipe:?} fills {}/{}",
            p.achieved_frames,
            p.target_frames
        );
        for (i, a) in p.clips.iter().enumerate() {
            for b in &p.clips[i + 1..] {
                assert!(
                    a.media_id != b.media_id
                        || a.source_out_frame <= b.source_in_frame
                        || b.source_out_frame <= a.source_in_frame,
                    "{a:?} overlaps {b:?}"
                );
            }
        }
        let sources: std::collections::BTreeSet<_> = p.clips.iter().map(|c| c.media_id).collect();
        assert!(sources.len() >= 2, "{recipe:?} should use several sources");
    }
}

#[test]
fn cuts_land_on_beats_and_transitions_keep_them_there() {
    let (media, reports) = fixtures();
    let p = plan_creative(&creative(3, 60, Some(Recipe::EpicReveal)), &media, &reports).unwrap();
    let beat = 30.0 * 60.0 / f64::from(p.bpm);
    let mut start = 0u64;
    for clip in &p.clips {
        let beats = start as f64 / beat;
        assert!(
            (beats - beats.round()).abs() < 0.12,
            "cut at {start} is {beats} beats"
        );
        start += clip.sequence_frames;
    }
}

#[test]
fn slow_motion_needs_a_source_with_enough_frames() {
    let (slow_media, slow_reports) = fixtures();
    let mut fast_media = slow_media.clone();
    let mut fast_reports = slow_reports.clone();
    for m in &mut fast_media {
        m.frame_rate = Rational32::new(60, 1);
        m.time_base = Rational32::new(1, 60);
        m.frame_count = 6000;
        m.duration = SrcTime::new(6000, Rational32::new(1, 60));
    }
    for (_, r) in &mut fast_reports {
        *r = report((60, 1), 6000, &windows(12, 480));
    }
    let slowed = |media: &[MediaDescriptor], reports: &[(MediaId, AnalysisReport)]| {
        (0..30)
            .flat_map(|seed| {
                let request = creative(seed, 60, Some(Recipe::MoodyFilm));
                plan_creative(&request, media, reports).unwrap().speeds
            })
            .map(|(_, pct)| pct)
            .collect::<Vec<_>>()
    };
    // Every 30 fps frame is needed in a 30 fps film.
    assert!(slowed(&slow_media, &slow_reports).is_empty());
    let speeds = slowed(&fast_media, &fast_reports);
    assert!(!speeds.is_empty() && speeds.iter().all(|pct| (50..100).contains(pct)));
}

#[test]
fn the_plan_fits_one_batch_applies_and_renders() {
    let (media, reports) = fixtures();
    for seed in 0..8 {
        let p = plan_creative(&creative(seed, 90, None), &media, &reports).unwrap();
        let requests = p.requests(Some(("music.wav".into(), -6.0))).unwrap();
        assert!(
            requests.len() <= aero_core::history::MAX_BATCH_COMMANDS,
            "seed {seed}: {} commands",
            requests.len()
        );
        let mut s = session(FrameRate::Fps30, &media);
        let rev =
            apply_creative_plan(&mut s, Rev(0), &p, Some(("music.wav".into(), -6.0))).unwrap();
        assert_ne!(rev, Rev(0));
        let view = s.timeline_view().unwrap();
        assert_eq!(view.clips.len(), p.clips.len());
        assert_eq!(s.look(), p.look);
        assert!(s.background_music().is_some());
        let rate = s.sequence_settings().0;
        RenderGraph::from_session(
            &s,
            rate,
            OutputResolution {
                width: 1920,
                height: 1080,
            },
        )
        .expect("render graph accepts the creative plan");
    }
}

#[test]
fn an_energetic_reel_cuts_faster_than_a_calm_journey() {
    let (media, reports) = fixtures();
    let avg = |recipe| {
        let p = plan_creative(&creative(4, 60, Some(recipe)), &media, &reports).unwrap();
        p.achieved_frames / p.clips.len() as u64
    };
    assert!(avg(Recipe::EnergeticReel) < avg(Recipe::CalmJourney));
}

#[test]
fn a_second_apply_is_refused() {
    let (media, reports) = fixtures();
    let p = plan_creative(&creative(1, 30, None), &media, &reports).unwrap();
    let mut s = session(FrameRate::Fps30, &media);
    let rev = apply_creative_plan(&mut s, Rev(0), &p, None).unwrap();
    assert!(matches!(
        apply_creative_plan(&mut s, rev, &p, None),
        Err(aero_planner::ApplyError::TimelineNotEmpty)
    ));
}
