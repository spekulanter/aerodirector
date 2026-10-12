use aero_analysis::{AnalysisReport, Candidate, REPORT_VERSION};
use aero_api::{
    EditRequest, MediaDescriptor, ProjectSession, Resolution, SessionError, TimelineClip,
};
use aero_core::{
    history::Rev,
    ids::{ClipId, MediaId, ProjectId},
    model::{SourceRuleKind, V1},
    source::ExactTime,
    time::{FLICKS_PER_SECOND, FrameRate, Rational32, SeqRange, SeqTime, SrcTime},
};
use aero_planner::{
    GapRegenApplyError, GapRegenError, PlanRequest, Style, apply_gap_regeneration,
    apply_initial_plan, plan, plan_gap_regeneration,
};
use aero_render::{OutputResolution, RenderGraph};

type Reports = Vec<(MediaId, AnalysisReport)>;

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

fn windows(count: u64, len: u64) -> Vec<(u64, u64, u16)> {
    (0..count)
        .map(|k| (k * len, (k + 1) * len, 900 - k as u16))
        .collect()
}

fn request(style: Style, target_seconds: u32, rate: FrameRate, first: u64) -> PlanRequest {
    PlanRequest {
        style,
        target_seconds,
        sequence_rate: rate,
        first_clip_id: ClipId(first),
    }
}

fn session(rate: FrameRate, media: &[MediaDescriptor]) -> ProjectSession {
    let mut s = ProjectSession::new(
        ProjectId(1),
        rate,
        Resolution {
            width: 1920,
            height: 1080,
        },
    );
    for m in media {
        s.register_media(m.clone()).unwrap();
    }
    s
}

fn sec(num: i128, den: i128) -> ExactTime {
    ExactTime::new(num, den).unwrap()
}

fn flicks(num: i64, den: i64) -> SeqTime {
    SeqTime(FLICKS_PER_SECOND * num / den)
}

fn rev(s: &ProjectSession) -> Rev {
    s.revision_state().revision
}

fn render_frames(s: &ProjectSession) -> u64 {
    let rate = s.sequence_settings().0;
    let out = OutputResolution {
        width: 1920,
        height: 1080,
    };
    RenderGraph::from_session(s, rate, out)
        .expect("render graph accepts regenerated boundaries")
        .total_frames
}

fn protect(s: &mut ProjectSession, clips: &[u64]) {
    for &id in clips {
        let r = rev(s);
        s.apply(
            r,
            EditRequest::SetProtected {
                clip_id: ClipId(id),
                protected: true,
            },
        )
        .unwrap();
    }
}

fn pin(s: &mut ProjectSession, start: SeqTime, end: SeqTime) {
    let r = rev(s);
    s.apply(
        r,
        EditRequest::SetPinnedRange {
            track_id: V1,
            range: SeqRange::new(start, end),
            pinned: true,
        },
    )
    .unwrap();
}

fn rule(
    s: &mut ProjectSession,
    kind: SourceRuleKind,
    media_id: u64,
    start: ExactTime,
    end: ExactTime,
) {
    let r = rev(s);
    s.apply(
        r,
        EditRequest::SetSourceRule {
            kind,
            media_id: MediaId(media_id),
            source_in: start,
            source_out: end,
            enabled: true,
        },
    )
    .unwrap();
}

fn gap_regen(
    s: &mut ProjectSession,
    req: &PlanRequest,
    reports: &Reports,
) -> Result<aero_planner::GapRegenOutcome, GapRegenApplyError> {
    let r = rev(s);
    apply_gap_regeneration(s, r, req, reports)
}

fn clips(s: &ProjectSession) -> Vec<TimelineClip> {
    s.timeline_view().unwrap().clips
}

fn assert_gap_free(s: &ProjectSession) {
    let clips = clips(s);
    let mut end = SeqTime::ZERO;
    for c in &clips {
        assert_eq!(c.sequence_start, end, "gap or overlap before {c:?}");
        end = SeqTime(end.0 + c.duration.0);
    }
}

/// Build a 30 fps session with 6 clips of 5 s each (ids 100..=105), total 30 s.
fn fixture_30s() -> (ProjectSession, Vec<MediaDescriptor>, Reports) {
    let m = vec![media(1, (30, 1), 15_000)];
    let reports = vec![(MediaId(1), report((30, 1), 15_000, &windows(20, 150)))];
    let mut s = session(FrameRate::Fps30, &m);
    let p = plan(
        &request(Style::Cinematic, 30, FrameRate::Fps30, 100),
        &m,
        &reports,
    )
    .unwrap();
    apply_initial_plan(&mut s, Rev(0), &p).unwrap();
    (s, m, reports)
}

// ---------------------------------------------------------------------------
// Test 1: Protected first anchor and exact 90 s total
// ---------------------------------------------------------------------------
#[test]
fn protected_first_anchor_and_exact_90s_total() {
    let (mut s, _, reports) = fixture_30s();
    protect(&mut s, &[100, 101, 102, 103]);
    let before = clips(&s);

    let out = gap_regen(
        &mut s,
        &request(Style::Cinematic, 90, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap();

    assert!(out.changed);
    assert_eq!(out.target_frames, 2700);
    assert_eq!(out.achieved_frames, 2700);
    assert_eq!(out.shortfall_frames, 0);
    assert_eq!(out.shortfall_reason, None);

    let after = clips(&s);
    assert_eq!(after[..4], before[..4], "anchors are byte-equal");
    assert!(after.iter().all(|c| c.protected == (c.clip_id.0 < 104)));
    assert_eq!(render_frames(&s), 2700);
    assert_gap_free(&s);
}

// ---------------------------------------------------------------------------
// Test 2: Unfillable lattice mismatch leaves project unchanged
// ---------------------------------------------------------------------------
#[test]
fn unfillable_lattice_mismatch_leaves_project_unchanged() {
    // 29.97 source on 30 fps sequence: step = 1001 seq frames.
    // A gap of 150 seq frames cannot be filled (1001 > 150).
    let m = vec![media(1, (30, 1), 15_000), media(2, (30_000, 1001), 4000)];
    let initial_reports = vec![
        (MediaId(1), report((30, 1), 15_000, &windows(20, 150))),
        (MediaId(2), report((30_000, 1001), 4000, &[])),
    ];
    let gap_reports = vec![
        (MediaId(1), report((30, 1), 15_000, &[])),
        (MediaId(2), report((30_000, 1001), 4000, &[(0, 2000, 900)])),
    ];
    let mut s = session(FrameRate::Fps30, &m);
    let p = plan(
        &request(Style::Cinematic, 30, FrameRate::Fps30, 100),
        &m,
        &initial_reports,
    )
    .unwrap();
    apply_initial_plan(&mut s, Rev(0), &p).unwrap();

    protect(&mut s, &[100, 102]);
    let hash = s.snapshot_hash();
    let r = rev(&s);

    let err = gap_regen(
        &mut s,
        &request(Style::Cinematic, 30, FrameRate::Fps30, 200),
        &gap_reports,
    )
    .unwrap_err();

    assert!(
        matches!(
            err,
            GapRegenApplyError::GapRegen(GapRegenError::GapUnfillable { .. })
        ),
        "expected GapUnfillable, got {err:?}"
    );
    assert_eq!((s.snapshot_hash(), rev(&s)), (hash, r));
}

// ---------------------------------------------------------------------------
// Test 3: Multiple gaps where one unfillable leaves all untouched
// ---------------------------------------------------------------------------
#[test]
fn multiple_gaps_one_unfillable_all_untouched() {
    let m = vec![media(1, (30, 1), 15_000), media(2, (30_000, 1001), 4000)];
    let initial_reports = vec![
        (MediaId(1), report((30, 1), 15_000, &windows(20, 150))),
        (MediaId(2), report((30_000, 1001), 4000, &[])),
    ];
    let gap_reports = vec![
        (MediaId(1), report((30, 1), 15_000, &[])),
        (MediaId(2), report((30_000, 1001), 4000, &[(0, 2000, 900)])),
    ];
    let mut s = session(FrameRate::Fps30, &m);
    let p = plan(
        &request(Style::Cinematic, 30, FrameRate::Fps30, 100),
        &m,
        &initial_reports,
    )
    .unwrap();
    apply_initial_plan(&mut s, Rev(0), &p).unwrap();

    protect(&mut s, &[100, 102, 104]);
    let hash = s.snapshot_hash();
    let before = clips(&s);

    let err = gap_regen(
        &mut s,
        &request(Style::Cinematic, 30, FrameRate::Fps30, 200),
        &gap_reports,
    )
    .unwrap_err();

    assert!(matches!(
        err,
        GapRegenApplyError::GapRegen(GapRegenError::GapUnfillable { .. })
    ));
    assert_eq!(s.snapshot_hash(), hash);
    assert_eq!(clips(&s), before, "all clips unchanged");
}

// ---------------------------------------------------------------------------
// Test 4: Pin inside gap splits it into two smaller gaps
// ---------------------------------------------------------------------------
#[test]
fn pin_inside_gap_splits_gap() {
    let m = vec![media(1, (30, 1), 15_000)];
    let reports = vec![(MediaId(1), report((30, 1), 15_000, &windows(20, 150)))];
    let mut s = session(FrameRate::Fps30, &m);
    let p = plan(
        &request(Style::Cinematic, 30, FrameRate::Fps30, 100),
        &m,
        &reports,
    )
    .unwrap();
    apply_initial_plan(&mut s, Rev(0), &p).unwrap();

    protect(&mut s, &[100, 104]);
    pin(&mut s, flicks(10, 1), flicks(15, 1));

    let out = gap_regen(
        &mut s,
        &request(Style::Cinematic, 90, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap();

    assert!(out.changed);
    assert_eq!(out.gaps_filled, 2);
    assert_eq!(out.achieved_frames, 2700);
    assert_eq!(out.shortfall_frames, 0);
    assert_gap_free(&s);
    assert_eq!(render_frames(&s), 2700);

    let after = clips(&s);
    let pinned = after.iter().find(|c| c.clip_id == ClipId(102)).unwrap();
    assert_eq!(pinned.sequence_start, flicks(10, 1));
}

// ---------------------------------------------------------------------------
// Test 5: NeverUse cut lattice handling
// ---------------------------------------------------------------------------
#[test]
fn never_use_cut_exact_boundaries() {
    let (mut s, _, reports) = fixture_30s();
    protect(&mut s, &[100, 102]);

    rule(&mut s, SourceRuleKind::NeverUse, 1, sec(5, 1), sec(10, 1));

    let out = gap_regen(
        &mut s,
        &request(Style::Cinematic, 30, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap();

    assert!(out.changed);
    for c in clips(&s) {
        let hit = c.source_in.cmp_exact(sec(10, 1)).unwrap().is_lt()
            && sec(5, 1).cmp_exact(c.source_out).unwrap().is_lt();
        assert!(!hit, "{c:?} uses a never-use interval");
    }
    assert_gap_free(&s);
}

// ---------------------------------------------------------------------------
// Test 6: Prefer ranking
// ---------------------------------------------------------------------------
#[test]
fn prefer_ranking_selects_preferred_candidate() {
    let m = vec![media(1, (30, 1), 15_000)];
    let reports = vec![(MediaId(1), report((30, 1), 15_000, &windows(20, 150)))];
    let mut s = session(FrameRate::Fps30, &m);
    let p = plan(
        &request(Style::Cinematic, 30, FrameRate::Fps30, 100),
        &m,
        &reports,
    )
    .unwrap();
    apply_initial_plan(&mut s, Rev(0), &p).unwrap();

    protect(&mut s, &[100, 102]);
    rule(&mut s, SourceRuleKind::Prefer, 1, sec(20, 1), sec(25, 1));

    let view = s.timeline_view().unwrap();
    let plan = plan_gap_regeneration(
        &request(Style::Highlight, 30, FrameRate::Fps30, 200),
        &m,
        &reports,
        &view,
    )
    .unwrap();

    let gap_clip = plan.gap_plans[0].clips.first().unwrap();
    assert_eq!(
        (gap_clip.source_in_frame, gap_clip.score),
        (600, 896),
        "preferred candidate should be selected first"
    );
}

// ---------------------------------------------------------------------------
// Test 7: Mixed 29.97/59.94 on 30fps with exact flick-grid placements
// ---------------------------------------------------------------------------
#[test]
fn mixed_ntsc_rates_exact_flick_grid() {
    let m_init = vec![
        media(1, (30_000, 1001), 3000),
        media(2, (60_000, 1001), 6000),
        media(3, (30, 1), 15_000),
    ];
    let reports_init = vec![
        (MediaId(1), report((30_000, 1001), 3000, &[(0, 2000, 900)])),
        (MediaId(2), report((60_000, 1001), 6000, &[(0, 2000, 800)])),
        (MediaId(3), report((30, 1), 15_000, &windows(20, 150))),
    ];
    let mut s = session(FrameRate::Fps30, &m_init);
    let p = plan(
        &request(Style::Cinematic, 30, FrameRate::Fps30, 100),
        &m_init,
        &reports_init,
    )
    .unwrap();
    apply_initial_plan(&mut s, Rev(0), &p).unwrap();

    protect(&mut s, &[100, 102]);

    let reports_regen = vec![
        (MediaId(1), report((30_000, 1001), 3000, &[(0, 2000, 900)])),
        (MediaId(2), report((60_000, 1001), 6000, &[(0, 2000, 800)])),
        (
            MediaId(3),
            report(
                (30, 1),
                15_000,
                &[
                    (1000, 1150, 950),
                    (450, 600, 897),
                    (600, 750, 896),
                    (750, 900, 895),
                ],
            ),
        ),
    ];

    let out = gap_regen(
        &mut s,
        &request(Style::Cinematic, 30, FrameRate::Fps30, 200),
        &reports_regen,
    )
    .unwrap();

    assert!(out.changed);
    assert_eq!(out.achieved_frames, 900);
    assert_eq!(out.shortfall_frames, 0);
    assert_gap_free(&s);

    let ff = FrameRate::Fps30.frame_flicks();
    for c in clips(&s) {
        assert_eq!(
            c.sequence_start.0 % ff,
            0,
            "clip {} start not on frame grid",
            c.clip_id.0
        );
        assert_eq!(
            c.duration.0 % ff,
            0,
            "clip {} duration not on frame grid",
            c.clip_id.0
        );
    }
    assert_eq!(render_frames(&s), out.achieved_frames);
}

// ---------------------------------------------------------------------------
// Test 8: Stale revision rejected, project byte-identical
// ---------------------------------------------------------------------------
#[test]
fn stale_revision_byte_identical() {
    let (mut s, _, reports) = fixture_30s();
    protect(&mut s, &[100, 102]);
    let hash = s.snapshot_hash();
    let r = rev(&s);

    let err = apply_gap_regeneration(
        &mut s,
        Rev(999),
        &request(Style::Cinematic, 30, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap_err();

    assert!(matches!(
        err,
        GapRegenApplyError::Session(SessionError::StaleRevision { .. })
    ));
    assert_eq!((s.snapshot_hash(), rev(&s)), (hash, r));
}

// ---------------------------------------------------------------------------
// Test 9: One-step undo
// ---------------------------------------------------------------------------
#[test]
fn one_step_undo() {
    let m = vec![media(1, (30, 1), 15_000)];
    let reports = vec![(MediaId(1), report((30, 1), 15_000, &windows(20, 150)))];
    let mut s = session(FrameRate::Fps30, &m);
    let p = plan(
        &request(Style::Cinematic, 30, FrameRate::Fps30, 100),
        &m,
        &reports,
    )
    .unwrap();
    apply_initial_plan(&mut s, Rev(0), &p).unwrap();

    protect(&mut s, &[100, 102]);
    let before = s.snapshot_hash();
    let head_before = rev(&s);

    let out = gap_regen(
        &mut s,
        &request(Style::Cinematic, 90, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap();
    assert!(out.changed);
    assert_eq!(out.revision, Rev(head_before.0 + 1));

    let r = rev(&s);
    s.undo(r).unwrap();
    assert_eq!(s.snapshot_hash(), before);
    assert_eq!(clips(&s).len(), 6);

    let r = rev(&s);
    s.redo(r).unwrap();
    assert_eq!(render_frames(&s), out.achieved_frames);
}

// ---------------------------------------------------------------------------
// Test 10: Interior gap with exact fill and anchor preservation
// ---------------------------------------------------------------------------
#[test]
fn interior_gap_exact_fill_preserves_anchors() {
    let (mut s, _, reports) = fixture_30s();
    protect(&mut s, &[100, 104]);
    let before = clips(&s);

    let out = gap_regen(
        &mut s,
        &request(Style::Cinematic, 90, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap();

    assert!(out.changed);
    assert_eq!(out.gaps_filled, 1);
    assert_eq!(out.achieved_frames, 2700);
    assert_eq!(out.shortfall_frames, 0);

    let after = clips(&s);
    assert_eq!(after[0], before[0], "first anchor byte-equal");
    let anchor2_before = before.iter().find(|c| c.clip_id == ClipId(104)).unwrap();
    let anchor2_after = after.iter().find(|c| c.clip_id == ClipId(104)).unwrap();
    assert_eq!(anchor2_after, anchor2_before, "second anchor byte-equal");
    assert_gap_free(&s);
    assert_eq!(render_frames(&s), 2700);
}

// ---------------------------------------------------------------------------
// Test 11: No interior gaps — pure tail regeneration
// ---------------------------------------------------------------------------
#[test]
fn no_interior_gaps_pure_tail_regen() {
    let (mut s, _, reports) = fixture_30s();
    protect(&mut s, &[100, 101, 102, 103, 104, 105]);

    let out = gap_regen(
        &mut s,
        &request(Style::Cinematic, 30, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap();

    assert!(!out.changed || out.achieved_frames == 900);
    assert_gap_free(&s);
}

// ---------------------------------------------------------------------------
// Test 12: Gap solver finds valid solution with multiple candidates
// ---------------------------------------------------------------------------
#[test]
fn gap_solver_finds_valid_solution() {
    let (mut s, _, _) = fixture_30s();
    protect(&mut s, &[100, 102]);

    let reports = vec![(
        MediaId(1),
        report(
            (30, 1),
            15_000,
            &[
                (1000, 1150, 950),
                (450, 600, 897),
                (600, 750, 896),
                (750, 900, 895),
            ],
        ),
    )];

    let out = gap_regen(
        &mut s,
        &request(Style::Cinematic, 30, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap();

    assert!(out.changed);
    assert_eq!(out.gaps_filled, 1);
    assert_gap_free(&s);
    assert_eq!(out.achieved_frames, 900);
    assert_eq!(out.shortfall_frames, 0);
}

// ---------------------------------------------------------------------------
// Test 13: Existing tail-regeneration tests still pass
// (covered by regeneration.rs — run via `cargo test --workspace`)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Test 14 (BLOCKING regression): target shorter than last fixed anchor end
// ---------------------------------------------------------------------------
#[test]
fn target_shorter_than_all_protected_anchors() {
    let (mut s, _, reports) = fixture_30s();
    // Protect all 6 clips (30 s total). Target 20 s < 30 s anchor extent.
    protect(&mut s, &[100, 101, 102, 103, 104, 105]);
    let hash = s.snapshot_hash();
    let r = rev(&s);

    let err = gap_regen(
        &mut s,
        &request(Style::Cinematic, 20, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap_err();

    assert!(
        matches!(
            err,
            GapRegenApplyError::GapRegen(GapRegenError::TargetShorterThanAnchors {
                anchor_frames: 900,
                target_frames: 600,
            })
        ),
        "expected TargetShorterThanAnchors {{ anchor_frames: 900, target_frames: 600 }}, got {err:?}"
    );
    assert_eq!((s.snapshot_hash(), rev(&s)), (hash, r));
}

// ---------------------------------------------------------------------------
// Test 15 (non-blocking regression): unfillable gap carries absolute bounds
// ---------------------------------------------------------------------------
#[test]
fn unfillable_gap_error_carries_absolute_boundaries() {
    let m = vec![media(1, (30, 1), 15_000), media(2, (30_000, 1001), 4000)];
    let initial_reports = vec![
        (MediaId(1), report((30, 1), 15_000, &windows(20, 150))),
        (MediaId(2), report((30_000, 1001), 4000, &[])),
    ];
    let gap_reports = vec![
        (MediaId(1), report((30, 1), 15_000, &[])),
        (MediaId(2), report((30_000, 1001), 4000, &[(0, 2000, 900)])),
    ];
    let mut s = session(FrameRate::Fps30, &m);
    let p = plan(
        &request(Style::Cinematic, 30, FrameRate::Fps30, 100),
        &m,
        &initial_reports,
    )
    .unwrap();
    apply_initial_plan(&mut s, Rev(0), &p).unwrap();

    // Protect clips 102 (10..15s = frames 300..450) and 104 (20..25s = 600..750).
    // Gap: 15..20s = frames 450..600.
    protect(&mut s, &[102, 104]);

    let view = s.timeline_view().unwrap();
    let err = plan_gap_regeneration(
        &request(Style::Cinematic, 30, FrameRate::Fps30, 200),
        &m,
        &gap_reports,
        &view,
    )
    .unwrap_err();

    match err {
        GapRegenError::GapUnfillable {
            start_frame: 450,
            end_frame: 600,
        } => {}
        other => {
            panic!("expected GapUnfillable {{ start_frame: 450, end_frame: 600 }}, got {other:?}")
        }
    }
}

// ---------------------------------------------------------------------------
// Test 16 (non-blocking regression): duplicate candidate windows — outcome
// clip IDs match the exact pick, not a fragile media/source_in search
// ---------------------------------------------------------------------------
#[test]
fn duplicate_candidate_windows_outcome_clip_ids_correct() {
    // Use a normal report for the initial plan (enough candidates for 30s).
    let m = vec![media(1, (30, 1), 15_000)];
    let initial_reports = vec![(MediaId(1), report((30, 1), 15_000, &windows(20, 150)))];
    let mut s = session(FrameRate::Fps30, &m);
    let p = plan(
        &request(Style::Cinematic, 30, FrameRate::Fps30, 100),
        &m,
        &initial_reports,
    )
    .unwrap();
    apply_initial_plan(&mut s, Rev(0), &p).unwrap();

    // Protect clips 100 (0..5s, source 0..150) and 102 (10..15s, source 300..450).
    // Gap: 5..10s = 150 frames. Anchor sources [0,150) and [300,450) are excluded.
    protect(&mut s, &[100, 102]);

    // Gap report: duplicate windows at [150, 300) — not excluded by anchor sources.
    // The gap solver will pick one; the outcome must report the correct clip id.
    let gap_reports = vec![(
        MediaId(1),
        report(
            (30, 1),
            15_000,
            &[
                (150, 300, 900), // window A: 5..10s, score 900
                (150, 300, 900), // window B: duplicate of A
                (450, 600, 800), // window C: 15..20s, score 800
            ],
        ),
    )];

    let view = s.timeline_view().unwrap();
    let plan = plan_gap_regeneration(
        &request(Style::Cinematic, 30, FrameRate::Fps30, 200),
        &m,
        &gap_reports,
        &view,
    )
    .unwrap();

    // Verify: gap plans have at least one clip, each with a non-zero unique clip ID.
    // This confirms the duplicate candidates are handled correctly — each pick gets
    // a unique clip ID, not a fragile media/source_in match that could fall back to ClipId(0).
    assert!(!plan.gap_plans.is_empty(), "expected at least one gap plan");
    let mut gap_clip_ids = std::collections::BTreeSet::new();
    for gp in &plan.gap_plans {
        assert!(
            !gp.clips.is_empty(),
            "gap plan should have at least one clip"
        );
        for clip in &gp.clips {
            assert_ne!(clip.clip_id, ClipId(0), "gap clip must not have ClipId(0)");
            assert!(
                gap_clip_ids.insert(clip.clip_id),
                "duplicate clip id {:?} in gap plans",
                clip.clip_id
            );
        }
    }
}

#[test]
fn no_source_reuse_across_two_gaps_plus_tail() {
    let m = vec![media(1, (30, 1), 10_000)];
    let mut s = session(FrameRate::Fps30, &m);

    // Initial timeline: 5 clips of 5 seconds (150 frames) each, total 25s (750 frames).
    // Clips:
    // 100: [0, 5s) - anchor 1
    // 101: [5, 10s) - gap 1
    // 102: [10, 15s) - anchor 2
    // 103: [15, 20s) - gap 2
    // 104: [20, 25s) - anchor 3
    let p = plan(
        &request(Style::Cinematic, 25, FrameRate::Fps30, 100),
        &m,
        &[(
            MediaId(1),
            report(
                (30, 1),
                10_000,
                &[
                    (0, 150, 990),
                    (150, 300, 980),
                    (300, 450, 970),
                    (450, 600, 960),
                    (600, 750, 950),
                ],
            ),
        )],
    )
    .unwrap();
    apply_initial_plan(&mut s, Rev(0), &p).unwrap();

    // Protect clips 100, 102, 104.
    // Gaps to replan:
    // - Gap 1: between clip 100 and 102 (5s = 150 frames)
    // - Gap 2: between clip 102 and 104 (5s = 150 frames)
    // - Tail: after clip 104 (target 35s => 10s tail = 300 frames)
    protect(&mut s, &[100, 102, 104]);

    // Provide candidates for regeneration:
    // Window 1: [1000, 1150) (150 frames) score 900 - best candidate for a 150-frame gap!
    // Window 2: [2000, 2150) (150 frames) score 800 - second best
    // Window 3: [3000, 3240) (240 frames) score 700 - 240 frames (8s cinematic cap) for tail
    let gap_reports = vec![(
        MediaId(1),
        report(
            (30, 1),
            10_000,
            &[(1000, 1150, 900), (2000, 2150, 800), (3000, 3240, 700)],
        ),
    )];

    let view = s.timeline_view().unwrap();
    let plan = plan_gap_regeneration(
        &request(Style::Cinematic, 33, FrameRate::Fps30, 200),
        &m,
        &gap_reports,
        &view,
    )
    .unwrap();

    assert_eq!(plan.gap_plans.len(), 2, "must have two interior gaps");
    assert_eq!(plan.gap_plans[0].clips.len(), 1, "gap 1 has 1 clip");
    assert_eq!(plan.gap_plans[1].clips.len(), 1, "gap 2 has 1 clip");
    assert_eq!(plan.clips.len(), 1, "tail has 1 clip");

    let gap1_clip = &plan.gap_plans[0].clips[0];
    let gap2_clip = &plan.gap_plans[1].clips[0];
    let tail_clip = &plan.clips[0];

    // Gap 1 chose Window 1 [1000, 1150)
    assert_eq!(
        (gap1_clip.source_in_frame, gap1_clip.source_out_frame),
        (1000, 1150)
    );
    // Gap 2 was prevented from reusing Window 1, and chose Window 2 [2000, 2150)
    assert_eq!(
        (gap2_clip.source_in_frame, gap2_clip.source_out_frame),
        (2000, 2150)
    );
    // Tail was prevented from reusing Windows 1 and 2, and chose Window 3 [3000, 3240)
    assert_eq!(
        (tail_clip.source_in_frame, tail_clip.source_out_frame),
        (3000, 3240)
    );

    // Verify all planned clips have disjoint source frame intervals on Media 1:
    let all_clips = [gap1_clip, gap2_clip, tail_clip];
    for (i, c1) in all_clips.iter().enumerate() {
        for (j, c2) in all_clips.iter().enumerate() {
            if i != j && c1.media_id == c2.media_id {
                let disjoint = c1.source_out_frame <= c2.source_in_frame
                    || c2.source_out_frame <= c1.source_in_frame;
                assert!(
                    disjoint,
                    "clips {:?} and {:?} overlap in source frames: [{}, {}) vs [{}, {})",
                    c1.clip_id,
                    c2.clip_id,
                    c1.source_in_frame,
                    c1.source_out_frame,
                    c2.source_in_frame,
                    c2.source_out_frame
                );
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Regression: consecutive protected anchors with Cinematic dissolves must not
// produce a frame deficit.  The render graph total_frames is the timeline
// extent (Σ durations), not the FFmpeg output length (Σ durations − transition
// overlap).  The planner fills raw timeline gaps exactly, so achieved_frames
// equals target_frames regardless of preserved dissolves between anchors.
// ---------------------------------------------------------------------------
#[test]
fn consecutive_anchor_dissolves_do_not_cause_frame_deficit() {
    // 30 fps, 6 clips of 5 s each (150 frames), Cinematic style with 24-frame
    // dissolves between consecutive clips.
    let (mut s, _, reports) = fixture_30s();

    // Protect clips 100–103: four consecutive anchors with three 24-frame
    // dissolves between them (72 frames of overlap).  The render graph must
    // report the timeline extent (2700), not the FFmpeg output length.
    protect(&mut s, &[100, 101, 102, 103]);

    let out = gap_regen(
        &mut s,
        &request(Style::Cinematic, 90, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap();

    assert!(out.changed);
    assert_eq!(out.target_frames, 2700);
    assert_eq!(out.achieved_frames, 2700);
    assert_eq!(out.shortfall_frames, 0);
    assert_gap_free(&s);
    assert_eq!(render_frames(&s), 2700);
}

// ---------------------------------------------------------------------------
// No-transition counterpart: Highlight style uses hard cuts (0-frame
// transitions).  Using the initial plan (not gap_regen) guarantees no
// protected clips retain prior transitions.  The render graph total_frames
// must equal the planner's target_frames (both are the timeline extent = Σ
// segment frame counts), and with no transitions this also equals the FFmpeg
// output duration.
// ---------------------------------------------------------------------------
#[test]
fn no_transition_initial_plan_total_equals_timeline_extent() {
    let m = vec![media(1, (30, 1), 15_000)];
    let reports = vec![(MediaId(1), report((30, 1), 15_000, &windows(20, 150)))];
    let mut s = session(FrameRate::Fps30, &m);

    // Highlight style: hard cuts, no dissolves.
    let p = plan(
        &request(Style::Highlight, 30, FrameRate::Fps30, 100),
        &m,
        &reports,
    )
    .unwrap();
    apply_initial_plan(&mut s, Rev(0), &p).unwrap();

    assert_gap_free(&s);
    // With no transitions, render_frames == timeline extent == FFmpeg output.
    let rendered = render_frames(&s);
    assert_eq!(rendered, 900, "30s × 30fps = 900 frames, no transitions");
    // All segments have zero transitions.
    let graph = RenderGraph::from_session(
        &s,
        FrameRate::Fps30,
        OutputResolution {
            width: 1920,
            height: 1080,
        },
    )
    .unwrap();
    assert!(
        graph
            .segments
            .iter()
            .all(|seg| seg.transition_in_frames == 0),
        "Highlight style produces no transitions"
    );
    assert_eq!(graph.total_frames, 900);
}
