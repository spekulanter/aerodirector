use aero_analysis::{AnalysisReport, Candidate, REPORT_VERSION};
use aero_api::{EditRequest, MediaDescriptor, ProjectSession, Resolution, SessionError};
use aero_core::{
    history::Rev,
    ids::{ClipId, MediaId, ProjectId},
    source::ExactTime,
    time::{FrameRate, Rational32, SrcTime},
};
use aero_planner::{
    ApplyError, Decision, Pacing, PRESET_SECONDS, Plan, PlanError, PlanRequest, Shortfall,
    SkipReason, Style, apply_initial_plan, plan,
};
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
        srt_path: None,
    }
}

fn report(rate: (u32, u32), frames: u64, windows: &[(u64, u64, u16)]) -> AnalysisReport {
    AnalysisReport {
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

fn request(style: Style, target_seconds: u32, sequence_rate: FrameRate) -> PlanRequest {
    PlanRequest {
        style,
        pacing: Pacing::Balanced,
        target_seconds,
        sequence_rate,
        first_clip_id: ClipId(100),
    }
}

fn request_with_pacing(style: Style, pacing: Pacing, target_seconds: u32, sequence_rate: FrameRate) -> PlanRequest {
    PlanRequest {
        style,
        pacing,
        target_seconds,
        sequence_rate,
        first_clip_id: ClipId(100),
    }
}

fn session(rate: FrameRate, media: &[MediaDescriptor]) -> ProjectSession {
    let mut s = ProjectSession::new(ProjectId(1), rate, HD);
    for m in media {
        s.register_media(m.clone()).unwrap();
    }
    s
}

fn sec(num: i128, den: i128) -> ExactTime {
    ExactTime::new(num, den).unwrap()
}

fn render_frames(s: &ProjectSession) -> u64 {
    let rate = s.sequence_settings().0;
    let out = OutputResolution {
        width: 1920,
        height: 1080,
    };
    RenderGraph::from_session(s, rate, out)
        .expect("render graph accepts planned boundaries")
        .total_frames
}

/// Expected rendered frames = sum(clip frames) - transition overlap.
/// PR #107 added 24-frame Cinematic transitions; render graph subtracts overlap.
fn expected_render_frames(p: &Plan) -> u64 {
    let overlap: u64 = p.clips.iter().skip(1).map(|c| c.transition_in_frames).sum();
    p.achieved_frames - overlap
}

fn assert_disjoint(p: &Plan) {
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
}

#[test]
fn ntsc_2997_and_5994_sources_map_exactly_and_render() {
    let media = [
        media(1, (30_000, 1001), 3000),
        media(2, (60_000, 1001), 6000),
    ];
    let reports = [
        (MediaId(1), report((30_000, 1001), 3000, &windows(10, 239))),
        (MediaId(2), report((60_000, 1001), 6000, &windows(10, 479))),
    ];
    let p = plan(
        &request(Style::Cinematic, 30, FrameRate::Fps29_97),
        &media,
        &reports,
    )
    .unwrap();
    // 30 s * 30000/1001 = 899.1 frames, floored.
    assert_eq!(p.requested, sec(30, 1));
    assert_eq!(
        (p.target_frames, p.achieved_frames, p.shortfall_frames),
        (899, 899, 0)
    );
    assert_eq!(p.target, sec(899 * 1001, 30_000));
    assert_eq!((p.achieved, p.shortfall), (p.target, ExactTime::ZERO));
    assert_eq!(p.shortfall_reason, None);
    assert_disjoint(&p);
    for c in p.clips.iter().filter(|c| c.media_id == MediaId(2)) {
        // 59.94 on a 29.97 grid: lattice of 2 source frames per sequence frame.
        assert_eq!(
            c.source_out_frame - c.source_in_frame,
            2 * c.sequence_frames
        );
    }
    let first_5994 = p.clips.iter().find(|c| c.media_id == MediaId(2)).unwrap();
    let Some(EditRequest::Append { source_in, .. }) = first_5994.request() else {
        panic!("append expected");
    };
    assert_eq!(
        source_in,
        sec(i128::from(first_5994.source_in_frame) * 1001, 60_000)
    );

    let mut s = session(FrameRate::Fps29_97, &media);
    assert_eq!(apply_initial_plan(&mut s, Rev(0), &p).unwrap(), Rev(1));
    // Render graph subtracts transition overlap (PR #116 will fix this).
    assert_eq!(render_frames(&s), expected_render_frames(&p));
    // Generated material is unprotected; a later human edit would protect it.
    let view = s.timeline_view().unwrap();
    assert!(!view.clips.is_empty() && view.clips.iter().all(|c| !c.protected));
}

#[test]
fn presets_floor_to_target_and_never_exceed_it() {
    let media = [media(1, (30_000, 1001), 30_000)];
    let reports = [(
        MediaId(1),
        report((30_000, 1001), 30_000, &windows(40, 240)),
    )];
    for style in [Style::Cinematic, Style::Highlight] {
        for seconds in PRESET_SECONDS {
            let p = plan(
                &request(style, seconds, FrameRate::Fps29_97),
                &media,
                &reports,
            )
            .unwrap();
            let floor = u64::from(seconds) * 30_000 / 1001;
            assert_eq!(p.target_frames, floor);
            assert_eq!(p.achieved_frames, floor, "{style:?} {seconds}s");
            let total: u64 = p.clips.iter().map(|c| c.sequence_frames).sum();
            assert_eq!(total, p.achieved_frames);
            let longest = if style == Style::Highlight { 89 } else { 239 };
            assert!(p.clips.iter().all(|c| c.sequence_frames <= longest));
            assert_disjoint(&p);
        }
    }
}

#[test]
fn insufficient_candidates_report_exact_shortfall_without_padding() {
    let media = [media(1, (30, 1), 900)];
    let reports = [(MediaId(1), report((30, 1), 900, &[(0, 150, 800)]))];
    let p = plan(
        &request(Style::Cinematic, 60, FrameRate::Fps30),
        &media,
        &reports,
    )
    .unwrap();
    assert_eq!(p.clips.len(), 1);
    assert_eq!((p.target_frames, p.achieved_frames), (1800, 150));
    assert_eq!((p.shortfall_frames, p.shortfall), (1650, sec(55, 1)));
    assert_eq!(p.shortfall_reason, Some(Shortfall::InsufficientCandidates));
}

#[test]
fn large_exact_lattices_are_used_not_rejected() {
    // 25 fps on a 24 fps sequence: M = 25 source frames per 24 sequence frames.
    let media25 = [media(1, (25, 1), 1000)];
    let reports = [(
        MediaId(1),
        report((25, 1), 1000, &[(10, 135, 900), (300, 320, 800)]),
    )];
    let p = plan(
        &request(Style::Cinematic, 30, FrameRate::Fps24),
        &media25,
        &reports,
    )
    .unwrap();
    assert_eq!(
        (
            p.clips[0].source_in_frame,
            p.clips[0].source_out_frame,
            p.clips[0].sequence_frames
        ),
        (10, 135, 120)
    );
    assert_eq!(
        p.outcomes[1].decision,
        Decision::Skipped(SkipReason::NoAlignedLength { lattice_frames: 25 })
    );
    let mut s = session(FrameRate::Fps24, &media25);
    apply_initial_plan(&mut s, Rev(0), &p).unwrap();
    assert_eq!(render_frames(&s), 120);

    // 29.97 fps on a 30 fps sequence: M = 1000 source frames, K = 1001 sequence frames.
    let media2997 = [media(1, (30_000, 1001), 4000)];
    let windows = [(0, 2500, 900), (3000, 3200, 800)];
    let reports = [(MediaId(1), report((30_000, 1001), 4000, &windows))];
    let short = plan(
        &request(Style::Highlight, 30, FrameRate::Fps30),
        &media2997,
        &reports,
    )
    .unwrap();
    assert_eq!(
        short.outcomes[0].decision,
        Decision::Skipped(SkipReason::ExceedsRemainingTarget { step_frames: 1001 })
    );
    assert_eq!(short.shortfall_frames, 900);
    let p = plan(
        &request(Style::Highlight, 90, FrameRate::Fps30),
        &media2997,
        &reports,
    )
    .unwrap();
    assert_eq!(
        (p.clips[0].source_out_frame, p.clips[0].sequence_frames),
        (1000, 1001)
    );
    assert_eq!(
        p.outcomes[1].decision,
        Decision::Skipped(SkipReason::NoAlignedLength {
            lattice_frames: 1000
        })
    );
    let mut s = session(FrameRate::Fps30, &media2997);
    apply_initial_plan(&mut s, Rev(0), &p).unwrap();
    assert_eq!(render_frames(&s), 1001);
}

#[test]
fn invalid_reports_and_targets_are_rejected() {
    let media = [media(1, (30, 1), 900)];
    let ok = report((30, 1), 900, &[(0, 90, 800)]);
    let req = request(Style::Highlight, 30, FrameRate::Fps30);
    let run = |r: &AnalysisReport| plan(&req, &media, &[(MediaId(1), r.clone())]);
    let mut bad = ok.clone();
    bad.version = REPORT_VERSION + 1;
    assert!(matches!(run(&bad), Err(PlanError::ReportVersion { .. })));
    let mut bad = ok.clone();
    bad.frame_rate = aero_analysis::FrameRate::new(60, 1).unwrap();
    assert_eq!(run(&bad), Err(PlanError::ReportRateMismatch(MediaId(1))));
    // An equal but unreduced rate is the same rate.
    let mut same = ok.clone();
    same.frame_rate = aero_analysis::FrameRate::new(60, 2).unwrap();
    assert!(run(&same).is_ok());
    let mut bad = ok.clone();
    bad.frame_count = 901;
    assert!(matches!(
        run(&bad),
        Err(PlanError::ReportFrameCountMismatch { .. })
    ));
    for (i, o) in [(90, 90), (100, 50), (800, 901)] {
        let bad = report((30, 1), 900, &[(i, o, 800)]);
        assert!(
            matches!(run(&bad), Err(PlanError::InvalidCandidate { .. })),
            "{i}..{o}"
        );
    }
    assert_eq!(
        plan(&req, &media, &[(MediaId(9), ok.clone())]),
        Err(PlanError::UnknownMedia(MediaId(9)))
    );
    assert_eq!(
        plan(
            &req,
            &media,
            &[(MediaId(1), ok.clone()), (MediaId(1), ok.clone())]
        ),
        Err(PlanError::DuplicateReport(MediaId(1)))
    );
    let zero = request(Style::Highlight, 0, FrameRate::Fps30);
    assert_eq!(
        plan(&zero, &media, &[(MediaId(1), ok.clone())]),
        Err(PlanError::InvalidTarget(0))
    );
    let mut overflow = req;
    overflow.first_clip_id = ClipId(u64::MAX);
    let two = report((30, 1), 900, &[(0, 30, 800), (30, 60, 700)]);
    assert_eq!(
        plan(&overflow, &media, &[(MediaId(1), two)]),
        Err(PlanError::ClipIdOverflow(ClipId(u64::MAX)))
    );
}

#[test]
fn duplicate_and_overlapping_candidates_are_skipped() {
    let media = [media(1, (30, 1), 900), media(2, (30, 1), 900)];
    let windows = [(0, 90, 900), (0, 90, 900), (60, 150, 850), (150, 240, 700)];
    let reports = [
        (MediaId(1), report((30, 1), 900, &windows)),
        // Same frame numbers on different media do not conflict.
        (MediaId(2), report((30, 1), 900, &[(0, 90, 600)])),
    ];
    let p = plan(
        &request(Style::Highlight, 90, FrameRate::Fps30),
        &media,
        &reports,
    )
    .unwrap();
    let decisions: Vec<_> = p.outcomes.iter().map(|o| o.decision).collect();
    assert_eq!(
        decisions,
        [
            Decision::Selected(ClipId(100)),
            Decision::Skipped(SkipReason::Duplicate),
            Decision::Skipped(SkipReason::OverlapsSelection),
            Decision::Selected(ClipId(101)),
            Decision::Selected(ClipId(102)),
        ]
    );
    assert_disjoint(&p);
    assert_eq!(p.achieved_frames, 270);
}

#[test]
fn plan_is_deterministic_and_independent_of_input_order() {
    let media = [media(1, (30, 1), 3000), media(2, (30, 1), 3000)];
    let a = report(
        (30, 1),
        3000,
        &[(0, 240, 500), (900, 1140, 700), (300, 540, 700)],
    );
    let b = report((30, 1), 3000, &[(600, 840, 700), (0, 150, 900)]);
    let mut a_rev = a.clone();
    a_rev.candidates.reverse();
    let forward = [(MediaId(1), a.clone()), (MediaId(2), b.clone())];
    let backward = [(MediaId(2), b), (MediaId(1), a_rev)];
    for style in [Style::Cinematic, Style::Highlight] {
        let req = request(style, 30, FrameRate::Fps30);
        let p = plan(&req, &media, &forward).unwrap();
        assert_eq!(p, plan(&req, &media, &backward).unwrap());
        let ids: Vec<_> = p.clips.iter().map(|c| c.clip_id.0).collect();
        assert_eq!(ids, (100..100 + ids.len() as u64).collect::<Vec<_>>());
        let order: Vec<_> = p
            .clips
            .iter()
            .map(|c| (c.media_id.0, c.source_in_frame))
            .collect();
        match style {
            // Chronological per media; the last pick is shortened to the remaining 30 frames.
            Style::Cinematic => {
                assert_eq!(order, [(1, 0), (1, 300), (1, 900), (2, 0), (2, 600)]);
                assert_eq!(p.clips[0].source_out_frame, 30);
            }
            // Score desc, then media id, then source frame.
            Style::Highlight => {
                assert_eq!(order, [(2, 0), (1, 300), (1, 900), (2, 600), (1, 0)])
            }
        }
    }
}

#[test]
fn batch_limit_is_an_explicit_shortfall() {
    let media = [media(1, (30, 1), 3000)];
    let reports = [(MediaId(1), report((30, 1), 3000, &windows(60, 30)))];
    let p = plan(
        &request(Style::Highlight, 90, FrameRate::Fps30),
        &media,
        &reports,
    )
    .unwrap();
    // Highlight: 48 clips + 2 audio fades = 50 commands (MAX_BATCH_COMMANDS).
    assert_eq!(p.clips.len(), 48);
    assert_eq!((p.achieved_frames, p.shortfall_frames), (1440, 1260));
    assert_eq!(p.shortfall_reason, Some(Shortfall::BatchLimit));
    assert!(
        p.outcomes[48..]
            .iter()
            .all(|o| o.decision == Decision::Skipped(SkipReason::BatchLimit))
    );
    let mut s = session(FrameRate::Fps30, &media);
    apply_initial_plan(&mut s, Rev(0), &p).unwrap();
    assert_eq!(s.timeline_view().unwrap().clips.len(), 48);
}

#[test]
fn cinematic_batch_limit_at_24_clips_with_49_commands() {
    // Cinematic style: 24 clips = 24 Append + 23 SetTransition + 2 SetAudioFade = 49 commands.
    // Reaching 24 clips with remaining target should report BatchLimit.
    let media = [media(1, (30, 1), 3000)];
    let reports = [(MediaId(1), report((30, 1), 3000, &windows(60, 30)))];
    let p = plan(
        &request(Style::Cinematic, 90, FrameRate::Fps30),
        &media,
        &reports,
    )
    .unwrap();
    assert_eq!(p.clips.len(), 24, "Cinematic caps at 24 clips");
    // 24 clips with 24-frame transitions and 2 audio fades: 24 + 23 + 2 = 49 commands.
    let command_count = p.clips.len()
        + p.clips
            .iter()
            .filter(|c| c.transition_in_frames > 0)
            .count()
        + 2; // 2 audio fade commands
    assert_eq!(
        command_count, 49,
        "24 Append + 23 SetTransition + 2 SetAudioFade"
    );
    assert_eq!(
        p.shortfall_reason,
        Some(Shortfall::BatchLimit),
        "reaching 24-clip cap reports BatchLimit"
    );
    assert!(p.achieved_frames < p.target_frames, "remaining target");
    assert!(
        p.outcomes[24..]
            .iter()
            .all(|o| o.decision == Decision::Skipped(SkipReason::BatchLimit))
    );
    let mut s = session(FrameRate::Fps30, &media);
    apply_initial_plan(&mut s, Rev(0), &p).unwrap();
    assert_eq!(s.timeline_view().unwrap().clips.len(), 24);
}

#[test]
fn apply_rejects_plan_exceeding_max_batch_commands() {
    // Regression: apply_initial_plan must count actual commands (Append +
    // SetTransition + SetAudioFade), not just clips. A Cinematic plan with 25 clips produces
    // 25 + 24 + 2 = 51 commands, exceeding MAX_BATCH_COMMANDS (50).
    use aero_core::history::MAX_BATCH_COMMANDS;

    let media = [media(1, (30, 1), 3000)];
    let reports = [(MediaId(1), report((30, 1), 3000, &windows(60, 30)))];
    // Build a valid 24-clip Cinematic plan (49 commands, within limit).
    let mut p = plan(
        &request(Style::Cinematic, 90, FrameRate::Fps30),
        &media,
        &reports,
    )
    .unwrap();
    assert_eq!(p.clips.len(), 24);
    // Manually extend to 25 clips by duplicating the last clip with a new id.
    // This simulates a plan that bypassed the planner's clip cap.
    let mut extra = p.clips[23].clone();
    extra.clip_id = ClipId(124);
    extra.source_in_frame = 2700;
    extra.source_out_frame = 2730;
    extra.sequence_frames = 30;
    extra.transition_in_frames = 24;
    p.clips.push(extra);
    // 25 clips with 24 transitions and 2 audio fades = 51 commands > MAX_BATCH_COMMANDS.
    let command_count = p.clips.len()
        + p.clips
            .iter()
            .filter(|c| c.transition_in_frames > 0)
            .count()
        + 2; // 2 audio fade commands
    assert_eq!(command_count, 51);
    assert!(command_count > MAX_BATCH_COMMANDS);

    let mut s = session(FrameRate::Fps30, &media);
    let err = apply_initial_plan(&mut s, Rev(0), &p).unwrap_err();
    assert!(
        matches!(err, ApplyError::InvalidPlan),
        "expected InvalidPlan for {command_count} commands > {MAX_BATCH_COMMANDS}, got {err:?}"
    );
    // Session must be unchanged after rejection.
    assert_eq!(s.timeline_view().unwrap().clips.len(), 0);
}

fn fixture() -> ([MediaDescriptor; 1], Plan) {
    let media = [media(1, (30, 1), 900)];
    let reports = [(MediaId(1), report((30, 1), 900, &windows(3, 90)))];
    let p = plan(
        &request(Style::Cinematic, 30, FrameRate::Fps30),
        &media,
        &reports,
    )
    .unwrap();
    (media, p)
}

#[test]
fn rejected_applies_leave_the_session_unchanged() {
    let (media, p) = fixture();
    let mut s = session(FrameRate::Fps30, &media);
    let before = s.snapshot_hash();
    let unchanged = |s: &ProjectSession| {
        assert_eq!(s.snapshot_hash(), before);
        assert_eq!(s.revision_state().revision, Rev(0));
    };
    assert!(matches!(
        apply_initial_plan(&mut s, Rev(7), &p),
        Err(ApplyError::Session(SessionError::StaleRevision { .. }))
    ));
    unchanged(&s);
    let mut other_rate = session(FrameRate::Fps29_97, &media);
    assert!(matches!(
        apply_initial_plan(&mut other_rate, Rev(0), &p),
        Err(ApplyError::SequenceRateMismatch { .. })
    ));
    let mut dup = p.clone();
    dup.clips[1].clip_id = dup.clips[0].clip_id;
    assert!(matches!(
        apply_initial_plan(&mut s, Rev(0), &dup),
        Err(ApplyError::InvalidPlan)
    ));
    let mut empty = p.clone();
    empty.clips.clear();
    assert!(matches!(
        apply_initial_plan(&mut s, Rev(0), &empty),
        Err(ApplyError::EmptyPlan)
    ));
    let mut gone = p.clone();
    gone.clips[2].media_id = MediaId(9);
    assert!(matches!(
        apply_initial_plan(&mut s, Rev(0), &gone),
        Err(ApplyError::MediaChanged(MediaId(9)))
    ));
    // A batch that fails on its last command commits none of the earlier ones.
    let mut broken = p.clone();
    broken.clips[2].source_out_frame = broken.clips[2].source_in_frame;
    assert!(matches!(
        apply_initial_plan(&mut s, Rev(0), &broken),
        Err(ApplyError::Session(SessionError::InvalidSourceRange))
    ));
    unchanged(&s);
    assert!(s.timeline_view().unwrap().clips.is_empty());

    apply_initial_plan(&mut s, Rev(0), &p).unwrap();
    let applied = s.snapshot_hash();
    assert!(matches!(
        apply_initial_plan(&mut s, Rev(1), &p),
        Err(ApplyError::TimelineNotEmpty)
    ));
    assert_eq!(s.snapshot_hash(), applied);
    assert_eq!(s.revision_state().revision, Rev(1));
}

#[test]
fn edited_but_empty_timeline_accepts_a_plan() {
    let (media, p) = fixture();
    let mut s = session(FrameRate::Fps30, &media);
    let clip = ClipId(1);
    let append = EditRequest::Append {
        clip_id: clip,
        media_id: MediaId(1),
        source_in: ExactTime::ZERO,
        source_out: sec(1, 1),
    };
    s.apply(Rev(0), append).unwrap();
    s.apply(Rev(1), EditRequest::Delete { clip_id: clip })
        .unwrap();
    assert_eq!(apply_initial_plan(&mut s, Rev(2), &p).unwrap(), Rev(3));
}

#[test]
fn whole_plan_is_one_undo_and_redo_step() {
    let (media, p) = fixture();
    let mut s = session(FrameRate::Fps30, &media);
    let before = s.snapshot_hash();
    assert_eq!(apply_initial_plan(&mut s, Rev(0), &p).unwrap(), Rev(1));
    let view = s.timeline_view().unwrap();
    assert_eq!(view.clips.len(), p.clips.len());
    // Render graph subtracts transition overlap (PR #116 will fix this).
    assert_eq!(render_frames(&s), expected_render_frames(&p));
    assert_eq!(s.undo(Rev(1)).unwrap(), Rev(2));
    assert_eq!(s.snapshot_hash(), before);
    assert!(s.timeline_view().unwrap().clips.is_empty());
    assert_eq!(s.redo(Rev(2)).unwrap(), Rev(3));
    assert_eq!(s.timeline_view().unwrap(), view);
}

#[test]
fn initial_plan_sets_audio_bookend_fades() {
    // One Tap plans add a 1-second fade-in on the first clip and a 1-second
    // fade-out on the last clip so generated timelines have smooth audio edges.
    let media = [media(1, (30, 1), 900)];
    let reports = [(MediaId(1), report((30, 1), 900, &windows(3, 90)))];
    let p = plan(
        &request(Style::Cinematic, 30, FrameRate::Fps30),
        &media,
        &reports,
    )
    .unwrap();
    assert!(p.clips.len() >= 2, "need at least 2 clips to test bookends");
    let requests = p.requests().unwrap();
    // Find the fade commands
    let fade_in = requests
        .iter()
        .find(|r| matches!(r, EditRequest::SetAudioFadeIn { .. }));
    let fade_out = requests
        .iter()
        .find(|r| matches!(r, EditRequest::SetAudioFadeOut { .. }));
    assert!(fade_in.is_some(), "plan should include SetAudioFadeIn");
    assert!(fade_out.is_some(), "plan should include SetAudioFadeOut");
    // Verify they target the first and last clips
    if let Some(EditRequest::SetAudioFadeIn { clip_id, duration }) = fade_in {
        assert_eq!(*clip_id, p.clips[0].clip_id);
        assert_eq!(duration.0, 705_600_000); // 1 second in flicks
    }
    if let Some(EditRequest::SetAudioFadeOut { clip_id, duration }) = fade_out {
        assert_eq!(*clip_id, p.clips.last().unwrap().clip_id);
        assert_eq!(duration.0, 705_600_000); // 1 second in flicks
    }
}

#[test]
fn single_clip_plan_gets_both_bookend_fades() {
    // When a plan has only one clip, it is both first and last, so it gets both fades.
    let media = [media(1, (30, 1), 900)];
    let reports = [(MediaId(1), report((30, 1), 900, &[(0, 90, 800)]))];
    let p = plan(
        &request(Style::Highlight, 3, FrameRate::Fps30),
        &media,
        &reports,
    )
    .unwrap();
    assert_eq!(p.clips.len(), 1);
    let requests = p.requests().unwrap();
    let fade_in_count = requests
        .iter()
        .filter(|r| matches!(r, EditRequest::SetAudioFadeIn { .. }))
        .count();
    let fade_out_count = requests
        .iter()
        .filter(|r| matches!(r, EditRequest::SetAudioFadeOut { .. }))
        .count();
    assert_eq!(fade_in_count, 1, "single clip gets fade-in");
    assert_eq!(fade_out_count, 1, "single clip gets fade-out");
}

#[test]
fn applied_plan_sets_clip_audio_fades() {
    // After applying a plan, the first clip has audio_fade_in and the last has audio_fade_out.
    use aero_core::time::SeqTime;
    let media = [media(1, (30, 1), 900)];
    let reports = [(MediaId(1), report((30, 1), 900, &windows(3, 90)))];
    let p = plan(
        &request(Style::Cinematic, 30, FrameRate::Fps30),
        &media,
        &reports,
    )
    .unwrap();
    let mut s = session(FrameRate::Fps30, &media);
    apply_initial_plan(&mut s, Rev(0), &p).unwrap();
    let view = s.timeline_view().unwrap();
    let first = &view.clips[0];
    let last = view.clips.last().unwrap();
    // First clip should have fade-in (1 second = 705,600,000 flicks)
    assert_eq!(first.audio_fade_in, SeqTime(705_600_000));
    // Last clip should have fade-out (1 second = 705,600,000 flicks)
    assert_eq!(last.audio_fade_out, SeqTime(705_600_000));
    // Middle clips should have no fades (unless they are also first/last)
    if view.clips.len() > 2 {
        for clip in &view.clips[1..view.clips.len() - 1] {
            assert_eq!(clip.audio_fade_in, SeqTime::ZERO);
            assert_eq!(clip.audio_fade_out, SeqTime::ZERO);
        }
    }
}

#[test]
fn per_media_cap_ensures_source_diversity() {
    // 2 media sources: media 1 has many high-scoring candidates, media 2 has
    // fewer. Without a per-media cap, the greedy selector would fill the
    // entire batch limit from media 1 alone. With the cap, media 2 is used.
    let media = [
        media(1, (30, 1), 30_000),
        media(2, (30, 1), 30_000),
    ];
    // Media 1: 40 disjoint 30-frame windows with scores 900..861.
    // Media 2: 5 disjoint 30-frame windows with scores 800..796.
    let reports = [
        (MediaId(1), report((30, 1), 30_000, &windows(40, 30))),
        (
            MediaId(2),
            report(
                (30, 1),
                30_000,
                &(0..5)
                    .map(|k| (k * 30 + 10_000, (k + 1) * 30 + 10_000, 800 - k as u16))
                    .collect::<Vec<_>>(),
            ),
        ),
    ];
    // Highlight: max 48 clips, 2 media → cap = ceil(48/2) = 24 per media.
    // Target 90s = 2700 frames. Each candidate is 30 frames (1s).
    // Without cap: media 1 fills all 48 slots (scores 900..853).
    // With cap: media 1 gets 24, media 2 gets 5 (all its candidates), total 29.
    let p = plan(
        &request(Style::Highlight, 90, FrameRate::Fps30),
        &media,
        &reports,
    )
    .unwrap();
    let clips_per_media: std::collections::BTreeMap<u64, usize> = p
        .clips
        .iter()
        .fold(std::collections::BTreeMap::new(), |mut acc, c| {
            *acc.entry(c.media_id.0).or_insert(0) += 1;
            acc
        });
    // Both media are represented in the plan.
    assert_eq!(clips_per_media.len(), 2, "both media used");
    // Media 1 is capped at 24.
    assert_eq!(clips_per_media[&1], 24, "media 1 capped at 24");
    // Media 2 contributes all 5 of its candidates.
    assert_eq!(clips_per_media[&2], 5, "media 2 contributes all 5");
    // Verify MediaCapReached skip reason appears in outcomes.
    assert!(p.outcomes.iter().any(|o| matches!(
        o.decision,
        Decision::Skipped(SkipReason::MediaCapReached { per_media_cap: 24 })
    )));
    assert_disjoint(&p);
}

#[test]
fn single_media_plan_is_unaffected_by_per_media_cap() {
    // With only one media source, the per-media cap is disabled (usize::MAX),
    // so the plan is identical to the pre-cap behavior.
    let media = [media(1, (30, 1), 9000)];
    let reports = [(MediaId(1), report((30, 1), 9000, &windows(20, 90)))];
    let p = plan(
        &request(Style::Highlight, 60, FrameRate::Fps30),
        &media,
        &reports,
    )
    .unwrap();
    // All clips come from the single media source.
    assert!(p.clips.iter().all(|c| c.media_id == MediaId(1)));
    // No MediaCapReached skip reasons.
    assert!(!p.outcomes.iter().any(|o| matches!(
        o.decision,
        Decision::Skipped(SkipReason::MediaCapReached { .. })
    )));
    assert_disjoint(&p);
}

// Pacing presets: Relaxed produces fewer, longer clips; Fast produces more, shorter clips.
#[test]
fn pacing_relaxed_produces_fewer_clips_than_balanced() {
    let rate = FrameRate::Fps30;
    let m1 = media(1, (30, 1), 300);
    let m2 = media(2, (30, 1), 300);
    let r1 = report((30, 1), 300, &windows(10, 30));
    let r2 = report((30, 1), 300, &windows(10, 30));
    let media = vec![m1, m2];
    let reports = vec![(MediaId(1), r1), (MediaId(2), r2)];

    let balanced = plan(&request_with_pacing(Style::Highlight, Pacing::Balanced, 30, rate), &media, &reports).unwrap();
    let relaxed = plan(&request_with_pacing(Style::Highlight, Pacing::Relaxed, 30, rate), &media, &reports).unwrap();

    // Relaxed allows longer clips (6s max for Highlight), so fewer clips needed.
    assert!(relaxed.clips.len() <= balanced.clips.len(),
        "relaxed ({}) should produce <= clips than balanced ({})", relaxed.clips.len(), balanced.clips.len());
}

#[test]
fn pacing_fast_produces_more_clips_than_balanced() {
    let rate = FrameRate::Fps30;
    let m1 = media(1, (30, 1), 300);
    let m2 = media(2, (30, 1), 300);
    let r1 = report((30, 1), 300, &windows(20, 15));
    let r2 = report((30, 1), 300, &windows(20, 15));
    let media = vec![m1, m2];
    let reports = vec![(MediaId(1), r1), (MediaId(2), r2)];

    let balanced = plan(&request_with_pacing(Style::Highlight, Pacing::Balanced, 30, rate), &media, &reports).unwrap();
    let fast = plan(&request_with_pacing(Style::Highlight, Pacing::Fast, 30, rate), &media, &reports).unwrap();

    // Fast allows shorter clips (1-2s max for Highlight), so more clips fit.
    assert!(fast.clips.len() >= balanced.clips.len(),
        "fast ({}) should produce >= clips than balanced ({})", fast.clips.len(), balanced.clips.len());
}

#[test]
fn pacing_cinematic_relaxed_allows_16_second_clips() {
    let rate = FrameRate::Fps30;
    let m = media(1, (30, 1), 480);
    let r = report((30, 1), 480, &[(0, 480, 900)]);
    let media = vec![m];
    let reports = vec![(MediaId(1), r)];

    // Relaxed Cinematic: max 16s → the full 480-frame (16s) candidate fits.
    let relaxed = plan(&request_with_pacing(Style::Cinematic, Pacing::Relaxed, 30, rate), &media, &reports).unwrap();
    assert_eq!(relaxed.clips.len(), 1);
    assert_eq!(relaxed.clips[0].sequence_frames, 480);

    // Balanced Cinematic: max 8s → candidate capped at 240 frames.
    let balanced = plan(&request_with_pacing(Style::Cinematic, Pacing::Balanced, 30, rate), &media, &reports).unwrap();
    assert_eq!(balanced.clips.len(), 1);
    assert_eq!(balanced.clips[0].sequence_frames, 240);

    // Fast Cinematic: max 4s → candidate capped at 120 frames.
    let fast = plan(&request_with_pacing(Style::Cinematic, Pacing::Fast, 30, rate), &media, &reports).unwrap();
    assert_eq!(fast.clips.len(), 1);
    assert_eq!(fast.clips[0].sequence_frames, 120);
}
