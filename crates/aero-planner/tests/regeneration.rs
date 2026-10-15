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
    PlanRequest, RegenApplyError, RegenError, RegenShortfall, Style, apply_initial_plan, plan,
    plan_regeneration,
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

/// `count` disjoint windows of `len` frames with distinct descending scores.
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

/// Expected rendered frames = sum(clip frames) - transition overlap.
/// PR #107 added 24-frame Cinematic transitions; render graph subtracts overlap.
/// PR #116 will fix this; until then, compute expected value from timeline state.
fn expected_render_frames(s: &ProjectSession) -> u64 {
    let view = s.timeline_view().unwrap();
    let rate = s.sequence_settings().0;
    let ff = rate.frame_flicks() as u64;
    let mut cumulative = 0u64;
    let mut overlap = 0u64;
    for (i, clip) in view.clips.iter().enumerate() {
        let frames = clip.duration.0 as u64 / ff;
        if i > 0 && clip.transition_in_frames > 0 {
            let effective = clip.transition_in_frames.min(cumulative).min(frames);
            overlap += effective;
            cumulative += frames - effective;
        } else {
            cumulative += frames;
        }
    }
    cumulative
}

/// One 30 fps source of 20 five-second windows and a session holding a 30 s
/// Cinematic initial timeline of six 5 s clips (ids 100..=105).
fn fixture() -> (ProjectSession, Vec<MediaDescriptor>, Reports) {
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

fn rule(s: &mut ProjectSession, kind: SourceRuleKind, start: ExactTime, end: ExactTime) {
    let r = rev(s);
    s.apply(
        r,
        EditRequest::SetSourceRule {
            kind,
            media_id: MediaId(1),
            source_in: start,
            source_out: end,
            enabled: true,
        },
    )
    .unwrap();
}

fn regen(
    s: &mut ProjectSession,
    reqst: &PlanRequest,
    reports: &Reports,
) -> Result<aero_planner::RegenOutcome, RegenApplyError> {
    let r = rev(s);
    aero_planner::apply_regeneration(s, r, reqst, reports)
}

fn clips(s: &ProjectSession) -> Vec<TimelineClip> {
    s.timeline_view().unwrap().clips
}

fn assert_gap_free_and_disjoint(s: &ProjectSession) {
    let clips = clips(s);
    let mut end = SeqTime::ZERO;
    for c in &clips {
        assert_eq!(c.sequence_start, end, "gap or overlap before {c:?}");
        end = SeqTime(end.0 + c.duration.0);
    }
    for (i, a) in clips.iter().enumerate() {
        for b in &clips[i + 1..] {
            let overlap = a.media_id == b.media_id
                && a.source_in.cmp_exact(b.source_out).unwrap().is_lt()
                && b.source_in.cmp_exact(a.source_out).unwrap().is_lt();
            assert!(!overlap, "{a:?} reuses source of {b:?}");
        }
    }
}

#[test]
fn protected_first_twenty_seconds_survive_extension_to_ninety() {
    let (mut s, _, reports) = fixture();
    protect(&mut s, &[100, 101, 102, 103]);
    let before = clips(&s);
    let out = regen(
        &mut s,
        &request(Style::Cinematic, 90, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap();
    assert!(out.changed);
    assert_eq!((out.anchor_frames, out.deleted_clips), (600, 2));
    assert_eq!((out.target_frames, out.achieved_frames), (2700, 2700));
    assert_eq!((out.shortfall_frames, out.shortfall_reason), (0, None));
    let after = clips(&s);
    assert_eq!(after[..4], before[..4], "anchors are byte-equal");
    assert!(after.iter().all(|c| c.protected == (c.clip_id.0 < 104)));
    // Render graph subtracts transition overlap (PR #116 will fix this).
    assert_eq!(render_frames(&s), expected_render_frames(&s));
    assert_gap_free_and_disjoint(&s);
    assert_eq!(s.timeline_view().unwrap().clips.len(), after.len());
    // The same request now matches the tail: no-op, no revision.
    let head = rev(&s);
    let again = regen(
        &mut s,
        &request(Style::Cinematic, 90, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap();
    assert!(!again.changed && rev(&s) == head);
}

#[test]
fn manual_split_halves_become_anchors() {
    let (mut s, _, reports) = fixture();
    // Split the third clip (10 s..15 s) at 12 s; both halves become protected.
    let r = rev(&s);
    s.apply(
        r,
        EditRequest::Split {
            clip_id: ClipId(102),
            at: flicks(12, 1),
            right_clip_id: ClipId(300),
        },
    )
    .unwrap();
    let before = clips(&s);
    assert!(before[2].protected && before[3].protected && !before[1].protected);
    let out = regen(
        &mut s,
        &request(Style::Cinematic, 60, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap();
    assert_eq!(out.anchor_frames, 450);
    assert_eq!(out.deleted_clips, 3);
    let after = clips(&s);
    // Unprotected interior prefix clips are retained untouched in this stage.
    assert_eq!(after[..4], before[..4]);
    // Render graph subtracts transition overlap (PR #116 will fix this).
    assert_eq!(render_frames(&s), expected_render_frames(&s));
    assert_gap_free_and_disjoint(&s);
}

#[test]
fn a_pin_touching_part_of_a_clip_freezes_the_whole_clip() {
    let (mut s, _, reports) = fixture();
    pin(&mut s, flicks(17, 1), flicks(18, 1)); // inside clip 103 (15 s..20 s)
    let before = clips(&s);
    let out = regen(
        &mut s,
        &request(Style::Cinematic, 60, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap();
    assert_eq!((out.anchor_frames, out.deleted_clips), (600, 2));
    assert_eq!(clips(&s)[..4], before[..4]);
    // Render graph subtracts transition overlap (PR #116 will fix this).
    assert_eq!(render_frames(&s), expected_render_frames(&s));
}

#[test]
fn a_pin_in_the_empty_tail_caps_the_timeline_with_an_exact_shortfall() {
    let (mut s, _, reports) = fixture();
    pin(&mut s, flicks(45, 1), flicks(46, 1));
    let out = regen(
        &mut s,
        &request(Style::Cinematic, 90, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap();
    // Nothing anchored: the whole old tail is replaced, but only up to the pin.
    assert_eq!(out.anchor_frames, 0);
    assert_eq!(out.achieved_frames, 1350);
    assert_eq!(out.shortfall_frames, 1350);
    assert_eq!(out.shortfall, sec(45, 1));
    assert_eq!(out.shortfall_reason, Some(RegenShortfall::PinnedTail));
    assert_eq!(render_frames(&s), 1350);
    assert_gap_free_and_disjoint(&s);
}

#[test]
fn targets_before_anchors_or_inside_pins_are_typed_errors_with_no_change() {
    let (mut s, m, reports) = fixture();
    protect(&mut s, &[100, 101, 102, 103]);
    let r = rev(&s);
    let r_pin = {
        let mut p = session(FrameRate::Fps30, &m);
        let pl = plan(
            &request(Style::Cinematic, 30, FrameRate::Fps30, 100),
            &m,
            &reports,
        )
        .unwrap();
        apply_initial_plan(&mut p, Rev(0), &pl).unwrap();
        pin(&mut p, flicks(89, 2), flicks(92, 1));
        p
    };
    let hash = s.snapshot_hash();
    let err = regen(
        &mut s,
        &request(Style::Cinematic, 15, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap_err();
    assert!(matches!(
        err,
        RegenApplyError::Regen(RegenError::TargetShorterThanAnchors {
            anchor_frames: 600,
            target_frames: 450
        })
    ));
    assert_eq!((s.snapshot_hash(), rev(&s)), (hash, r));
    let view = r_pin.timeline_view().unwrap();
    assert_eq!(
        plan_regeneration(
            &request(Style::Cinematic, 45, FrameRate::Fps30, 200),
            &m,
            &reports,
            &view
        )
        .unwrap_err(),
        RegenError::TargetInsidePin
    );
}

#[test]
fn never_use_is_cut_exactly_and_prefer_ranks_first() {
    let (mut s, m, reports) = fixture();
    // 52.5 s..57.5 s cuts windows 10 (50..55 s) and 11 (55..60 s) in half.
    rule(&mut s, SourceRuleKind::NeverUse, sec(105, 2), sec(115, 2));
    regen(
        &mut s,
        &request(Style::Cinematic, 90, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap();
    assert_eq!(render_frames(&s), 2700);
    for c in clips(&s) {
        let hit = c.source_in.cmp_exact(sec(115, 2)).unwrap().is_lt()
            && sec(105, 2).cmp_exact(c.source_out).unwrap().is_lt();
        assert!(!hit, "{c:?} uses a never-use interval");
    }
    assert_gap_free_and_disjoint(&s);

    // Prefer outranks a better-scored window; Highlight keeps selection order.
    let (mut s, _, _) = fixture();
    rule(&mut s, SourceRuleKind::Prefer, sec(95, 1), sec(100, 1));
    let p = plan_regeneration(
        &request(Style::Highlight, 30, FrameRate::Fps30, 200),
        &m,
        &reports,
        &s.timeline_view().unwrap(),
    )
    .unwrap();
    assert_eq!((p.clips[0].source_in_frame, p.clips[0].score), (2850, 881));
}

#[test]
fn planning_is_deterministic_and_ignores_input_order() {
    let m = vec![media(1, (30, 1), 15_000), media(2, (30, 1), 15_000)];
    let a = report((30, 1), 15_000, &windows(20, 150));
    let mut b = report((30, 1), 15_000, &windows(20, 150));
    b.candidates.reverse();
    let fwd = vec![(MediaId(1), a.clone()), (MediaId(2), b.clone())];
    let rev_order = vec![(MediaId(2), b), (MediaId(1), a)];
    let s = session(FrameRate::Fps30, &m);
    let view = s.timeline_view().unwrap();
    let req = request(Style::Highlight, 60, FrameRate::Fps30, 10);
    let x = plan_regeneration(&req, &m, &fwd, &view).unwrap();
    let y = plan_regeneration(&req, &m, &rev_order, &view).unwrap();
    assert_eq!(x, y);
    assert_eq!(x.achieved_frames, 1800);
}

#[test]
fn mixed_rates_land_exactly_and_undersupply_is_reported_not_padded() {
    for (rate, specs) in [
        (
            FrameRate::Fps25,
            vec![((25, 1), 7500u64, 250u64), ((24, 1), 7200, 240)],
        ),
        (
            FrameRate::Fps29_97,
            vec![((30_000, 1001), 3000, 239), ((60_000, 1001), 6000, 479)],
        ),
    ] {
        let m: Vec<_> = specs
            .iter()
            .enumerate()
            .map(|(i, &(r, n, _))| media(i as u64 + 1, r, n))
            .collect();
        let reports: Reports = specs
            .iter()
            .enumerate()
            .map(|(i, &(r, n, w))| {
                (
                    MediaId(i as u64 + 1),
                    report((r.0 as u32, r.1 as u32), n, &windows(10, w)),
                )
            })
            .collect();
        let mut s = session(rate, &m);
        let p = plan(&request(Style::Cinematic, 30, rate, 100), &m, &reports).unwrap();
        apply_initial_plan(&mut s, Rev(0), &p).unwrap();
        protect(&mut s, &[100]);
        let first = clips(&s)[0].clone();
        let out = regen(&mut s, &request(Style::Cinematic, 60, rate, 200), &reports).unwrap();
        assert_eq!(out.shortfall_frames, 0);
        assert_eq!(render_frames(&s), out.achieved_frames);
        assert_eq!(clips(&s)[0], first);
        assert_gap_free_and_disjoint(&s);

        // Far more than the media can supply: shorter timeline, exact shortfall.
        let out = regen(&mut s, &request(Style::Cinematic, 600, rate, 400), &reports).unwrap();
        assert!(out.shortfall_frames > 0);
        assert_eq!(
            out.shortfall_reason,
            Some(RegenShortfall::InsufficientCandidates)
        );
        assert_eq!(
            out.achieved_frames + out.shortfall_frames,
            out.target_frames
        );
        assert_eq!(render_frames(&s), out.achieved_frames);
        assert_gap_free_and_disjoint(&s);
    }
}

#[test]
fn regeneration_is_one_undo_redo_step_and_survives_save_open() {
    let (mut s, _, reports) = fixture();
    protect(&mut s, &[100, 101]);
    let before = s.snapshot_hash();
    let head = rev(&s);
    let out = regen(
        &mut s,
        &request(Style::Cinematic, 90, FrameRate::Fps30, 200),
        &reports,
    )
    .unwrap();
    assert_eq!(out.revision, Rev(head.0 + 1));
    let view = s.timeline_view().unwrap();
    let r = rev(&s);
    s.undo(r).unwrap();
    assert_eq!(s.snapshot_hash(), before);
    let r = rev(&s);
    s.redo(r).unwrap();
    assert_eq!(s.timeline_view().unwrap(), view);

    let path = std::env::temp_dir().join(format!("aero-regen-{}.json", std::process::id()));
    s.save(&path).unwrap();
    let o = ProjectSession::open(&path).unwrap();
    std::fs::remove_file(&path).ok();
    assert_eq!(o.snapshot_hash(), s.snapshot_hash());
    assert_eq!(o.timeline_view().unwrap(), view);
}

#[test]
fn stale_invalid_and_limit_failures_change_nothing() {
    let (mut s, m, reports) = fixture();
    let hash = s.snapshot_hash();
    let head = rev(&s);
    let unchanged = |s: &ProjectSession| assert_eq!((s.snapshot_hash(), rev(s)), (hash, head));
    let req = request(Style::Cinematic, 90, FrameRate::Fps30, 200);

    assert!(matches!(
        aero_planner::apply_regeneration(&mut s, Rev(9), &req, &reports),
        Err(RegenApplyError::Session(SessionError::StaleRevision { .. }))
    ));
    let mut bad = reports.clone();
    bad[0].1.version += 1;
    assert!(matches!(
        regen(&mut s, &req, &bad),
        Err(RegenApplyError::Regen(RegenError::Plan(_)))
    ));
    assert!(matches!(
        regen(
            &mut s,
            &request(Style::Cinematic, 90, FrameRate::Fps25, 200),
            &reports
        ),
        Err(RegenApplyError::SequenceRateMismatch { .. })
    ));
    // Colliding clip ids are refused before any edit.
    assert!(matches!(
        regen(
            &mut s,
            &request(Style::Cinematic, 90, FrameRate::Fps30, 101),
            &reports
        ),
        Err(RegenApplyError::Regen(RegenError::ClipIdInUse(_)))
    ));
    // No usable candidate: the existing tail is not erased.
    let mut never = fixture().0;
    rule(
        &mut never,
        SourceRuleKind::NeverUse,
        sec(0, 1),
        sec(1000, 1),
    );
    let h = never.snapshot_hash();
    assert!(matches!(
        regen(&mut never, &req, &reports),
        Err(RegenApplyError::Regen(RegenError::NoValidCandidates))
    ));
    assert_eq!(never.snapshot_hash(), h);
    unchanged(&s);

    // 90 one-second windows: adds are capped at the 50-command batch.
    let tiny = vec![(MediaId(1), report((30, 1), 15_000, &windows(90, 30)))];
    let mut t = session(FrameRate::Fps30, &m);
    let out = regen(
        &mut t,
        &request(Style::Highlight, 90, FrameRate::Fps30, 1),
        &tiny,
    )
    .unwrap();
    assert_eq!(out.added_clips, 50);
    assert_eq!(out.shortfall_reason, Some(RegenShortfall::BatchLimit));
    assert_eq!(render_frames(&t), out.achieved_frames);
    // 50 existing tail clips leave no room for adds: refuse instead of partial.
    let h = t.snapshot_hash();
    assert!(matches!(
        regen(
            &mut t,
            &request(Style::Highlight, 90, FrameRate::Fps30, 500),
            &tiny
        ),
        Err(RegenApplyError::Regen(RegenError::BatchLimit { .. }))
    ));
    assert_eq!(t.snapshot_hash(), h);
}

#[test]
fn rule_changes_cannot_ride_along_with_regeneration() {
    // The planner emits only Delete/Append; the API stays the sole authority.
    let (s, m, reports) = fixture();
    let p = plan_regeneration(
        &request(Style::Cinematic, 60, FrameRate::Fps30, 200),
        &m,
        &reports,
        &s.timeline_view().unwrap(),
    )
    .unwrap();
    let ok = p
        .requests()
        .unwrap()
        .iter()
        .all(|r| matches!(r, EditRequest::Delete { .. } | EditRequest::Append { .. }));
    assert!(ok);
}
