use super::*;
use aero_core::{ids::ClipId, source::ExactTime};
use std::{process::Command, sync::mpsc, thread, time::Duration};

fn wait(state: &AppState, id: u32) -> JobStatus {
    let deadline = Instant::now() + Duration::from_secs(120);
    loop {
        let s = state.jobs.entries.lock().unwrap()[&id].status.clone();
        if matches!(
            s.state,
            JobState::Done | JobState::Failed | JobState::Cancelled
        ) {
            return s;
        }
        assert!(Instant::now() < deadline, "job timed out: {s:?}");
        thread::sleep(Duration::from_millis(10));
    }
}
fn barrier(jobs: &Jobs) -> mpsc::Sender<()> {
    let (release, rx) = mpsc::channel();
    let (ready, ready_rx) = mpsc::channel();
    jobs.queue.submit(move |_, _| {
        ready.send(()).unwrap();
        rx.recv().unwrap();
        Ok(())
    });
    ready_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    release
}
#[test]
fn native_synthetic_import_preview_export_and_session_cancellation() {
    let ffmpeg = std::env::var_os("AERO_FFMPEG").unwrap_or_else(|| "ffmpeg".into());
    // Required acceptance: missing FFmpeg is a failure, never a reported pass.
    assert!(
        Command::new(&ffmpeg)
            .arg("-version")
            .output()
            .unwrap()
            .status
            .success()
    );
    let root = scoped_cache(std::env::temp_dir().join("aero-host-tests"), 0);
    std::fs::create_dir_all(root.join("source/DCIM/DJI_001")).unwrap();
    let source = root.join("source/DCIM/DJI_001/synthetic.mp4");
    let out = Command::new(&ffmpeg)
        .args([
            "-hide_banner",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc=size=320x180:rate=30000/1001",
            "-frames:v",
            "6",
            "-c:v",
            "mpeg4",
        ])
        .arg(&source)
        .output()
        .unwrap();
    assert!(out.status.success(), "synthetic fixture generation failed");
    let app = tauri::test::mock_app();
    app.manage(AppState::default());
    let state = app.state::<AppState>();
    project_new(state.clone(), FrameRate::Fps29_97, 320, 180).unwrap();
    let events = Arc::new(Mutex::new(Vec::<JobStatus>::new()));
    let recorded = events.clone();
    let emit: Emit = Arc::new(move |s| recorded.lock().unwrap().push(s.clone()));
    let cache = root.join("cache");
    let import_id = start_import(
        &state,
        vec![root.join("source/DCIM").to_string_lossy().into_owned()],
        cache.clone(),
        emit.clone(),
    )
    .unwrap();
    let imported = wait(&state, import_id);
    assert_eq!(imported.state, JobState::Done, "{imported:?}");
    let done = imported.completion.unwrap();
    assert_eq!(done.imported.len(), 1);
    assert_eq!(done.thumbnails.len(), 1);
    let snapshot = get_state(state.clone()).unwrap();
    assert_eq!(snapshot.media.len(), 1);
    assert!(snapshot.dirty);
    assert!(PathBuf::from(&snapshot.thumbnails[0].path).is_file());
    let media_id = snapshot.media[0].id;
    apply_edit(
        state.clone(),
        Rev(0),
        EditRequest::Append {
            clip_id: ClipId(1),
            media_id,
            source_in: ExactTime::new(0, 1).unwrap(),
            source_out: ExactTime::new(1001, 5000).unwrap(),
        },
    )
    .unwrap();
    assert_eq!(
        start_render(&state, Some(Rev(0)), None, cache.clone(), emit.clone())
            .unwrap_err()
            .code,
        "stale_revision"
    );
    // A proxy preview must succeed with the original temporarily unavailable.
    let hidden_source = source.with_extension("hidden");
    std::fs::rename(&source, &hidden_source).unwrap();
    let preview_id = start_render(&state, Some(Rev(1)), None, cache.clone(), emit.clone()).unwrap();
    let preview = wait(&state, preview_id);
    assert_eq!(preview.state, JobState::Done, "{preview:?}");
    let completion = preview.completion.unwrap();
    assert_eq!(completion.revision, Some(Rev(1)));
    assert!(completion.wall_time_ms > 0);
    let preview_path = PathBuf::from(completion.path.unwrap());
    assert!(preview_path.is_file());
    std::fs::rename(&hidden_source, &source).unwrap();
    let preview_facts = probe(&preview_path);
    assert_eq!(preview_facts.frame_count, 6);
    let saved = root.join("project.json");
    project_save_as(state.clone(), saved.to_string_lossy().into_owned()).unwrap();
    project_close(state.clone()).unwrap();
    project_open(state.clone(), saved.to_string_lossy().into_owned()).unwrap();
    assert_eq!(get_state(state.clone()).unwrap().thumbnails.len(), 1);
    let settings = state
        .project
        .lock()
        .unwrap()
        .as_ref()
        .unwrap()
        .session
        .sequence_settings();
    assert_eq!(settings.0, FrameRate::Fps29_97);
    assert_eq!(settings.1.width, 320);
    // Reopened revisions reset, but previews must remain in distinct session caches.
    let reopened_id =
        start_render(&state, Some(Rev(0)), None, cache.clone(), emit.clone()).unwrap();
    let reopened = wait(&state, reopened_id);
    assert_eq!(reopened.state, JobState::Done, "{reopened:?}");
    assert_ne!(
        reopened.completion.unwrap().path.unwrap(),
        preview_path.to_string_lossy()
    );
    // Prove exports resolve originals by hiding the registered proxy.
    let proxy = PathBuf::from(&snapshot.media[0].proxy_path.clone().unwrap());
    let hidden_proxy = proxy.with_extension("hidden");
    std::fs::rename(&proxy, &hidden_proxy).unwrap();
    for (preset, width, height) in [
        (ExportPreset::Export1080p, 1920, 1080),
        (ExportPreset::Export4K30, 3840, 2160),
    ] {
        let destination = root.join(format!("exports/{width}.mp4"));
        let job = start_render(
            &state,
            None,
            Some((preset, destination.clone(), false, false)),
            cache.clone(),
            emit.clone(),
        )
        .unwrap();
        let result = wait(&state, job);
        assert_eq!(result.state, JobState::Done, "{result:?}");
        let facts = probe(&destination);
        assert_eq!(
            (facts.width, facts.height, facts.frame_count),
            (width, height, 6)
        );
        let before = std::fs::read(&destination).unwrap();
        let refused = start_render(
            &state,
            None,
            Some((preset, destination.clone(), false, false)),
            cache.clone(),
            emit.clone(),
        )
        .unwrap();
        assert_eq!(wait(&state, refused).error.unwrap().code, "output_exists");
        assert_eq!(std::fs::read(&destination).unwrap(), before);
        let overwrite = start_render(
            &state,
            None,
            Some((preset, destination, true, false)),
            cache.clone(),
            emit.clone(),
        )
        .unwrap();
        assert_eq!(wait(&state, overwrite).state, JobState::Done);
    }
    std::fs::rename(&hidden_proxy, &proxy).unwrap();
    let unsafe_job = start_render(
        &state,
        None,
        Some((
            ExportPreset::Export1080p,
            source.with_file_name("unsafe.mp4"),
            true,
            false,
        )),
        cache.clone(),
        emit.clone(),
    )
    .unwrap();
    assert_eq!(wait(&state, unsafe_job).state, JobState::Failed);
    assert!(!source.with_file_name("unsafe.mp4").exists());
    // An edit made while a preview waits in the queue suppresses its result.
    let release = barrier(&state.jobs);
    let stale_preview =
        start_render(&state, Some(Rev(0)), None, cache.clone(), emit.clone()).unwrap();
    apply_edit(
        state.clone(),
        Rev(0),
        EditRequest::Append {
            clip_id: ClipId(2),
            media_id,
            source_in: ExactTime::new(0, 1).unwrap(),
            source_out: ExactTime::new(1001, 5000).unwrap(),
        },
    )
    .unwrap();
    release.send(()).unwrap();
    let stale_status = wait(&state, stale_preview);
    assert_eq!(stale_status.state, JobState::Cancelled);
    assert!(stale_status.completion.is_none());
    undo(state.clone(), Rev(1)).unwrap();
    // Equal-revision preview requests also supersede queued predecessors.
    let release = barrier(&state.jobs);
    let older = start_render(&state, Some(Rev(2)), None, cache.clone(), emit.clone()).unwrap();
    let newer = start_render(&state, Some(Rev(2)), None, cache.clone(), emit.clone()).unwrap();
    assert_eq!(
        job_status(state.clone(), older)
            .unwrap()
            .error
            .unwrap()
            .code,
        "job_cancelled"
    );
    cancel_job(state.clone(), newer).unwrap();
    release.send(()).unwrap();
    assert_eq!(wait(&state, newer).state, JobState::Cancelled);
    // A running preview is cancelled on close, including its completion event.
    let (running_preview, running_rx) = mpsc::channel();
    let run_emit: Emit = Arc::new(move |s| {
        if s.state == JobState::Running {
            let _ = running_preview.send(());
        }
    });
    let active_preview = start_render(&state, Some(Rev(2)), None, cache.clone(), run_emit).unwrap();
    running_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    project_close(state.clone()).unwrap();
    assert_eq!(wait(&state, active_preview).state, JobState::Cancelled);
    project_open(state.clone(), saved.to_string_lossy().into_owned()).unwrap();
    // A closed/superseded session cannot receive a queued import or export.
    let release = barrier(&state.jobs);
    let stale = start_import(
        &state,
        vec![source.to_string_lossy().into_owned()],
        cache.clone(),
        emit.clone(),
    )
    .unwrap();
    let stale_export = start_render(
        &state,
        None,
        Some((
            ExportPreset::Export1080p,
            root.join("exports/stale.mp4"),
            false,
            false,
        )),
        cache.clone(),
        emit.clone(),
    )
    .unwrap();
    project_close(state.clone()).unwrap();
    project_new(state.clone(), FrameRate::Fps25, 640, 360).unwrap();
    release.send(()).unwrap();
    assert_eq!(wait(&state, stale).state, JobState::Cancelled);
    assert_eq!(wait(&state, stale_export).state, JobState::Cancelled);
    assert!(get_state(state.clone()).unwrap().media.is_empty());
    assert!(!root.join("exports/stale.mp4").exists());
    // Running import cancellation: signal on Running, before any FFmpeg/registration.
    let (running, rx) = mpsc::channel();
    let run_emit: Emit = Arc::new(move |s| {
        if s.state == JobState::Running {
            let _ = running.send(());
        }
    });
    let active = start_import(
        &state,
        vec![source.to_string_lossy().into_owned()],
        cache.clone(),
        run_emit,
    )
    .unwrap();
    rx.recv_timeout(Duration::from_secs(5)).unwrap();
    project_new(state.clone(), FrameRate::Fps25, 640, 360).unwrap();
    assert_eq!(wait(&state, active).state, JobState::Cancelled);
    let release = barrier(&state.jobs);
    release.send(()).unwrap(); // drains the cancelled running work
    assert!(get_state(state.clone()).unwrap().media.is_empty());
    assert_eq!(
        start_render(
            &state,
            None,
            Some((
                ExportPreset::Export4K30,
                root.join("exports/25fps.mp4"),
                false,
                false
            )),
            cache,
            emit
        )
        .unwrap_err()
        .code,
        "unsupported_export_rate"
    );
    assert!(
        events
            .lock()
            .unwrap()
            .iter()
            .any(|s| s.id == preview_id && s.state == JobState::Done)
    );
    assert!(
        events
            .lock()
            .unwrap()
            .iter()
            .any(|s| s.state == JobState::Cancelled)
    );
    std::fs::remove_dir_all(root).unwrap();
}

fn probe(path: &std::path::Path) -> import::ProbeFacts {
    let ffprobe = std::env::var_os("AERO_FFPROBE").unwrap_or_else(|| "ffprobe".into());
    let out = Command::new(ffprobe)
        .args(["-v", "error", "-show_streams", "-of", "json"])
        .arg(path)
        .output()
        .unwrap();
    assert!(out.status.success());
    import::parse_probe_json(&out.stdout).unwrap()
}

const NO_FFMPEG: &str = "aero-test-no-such-ffmpeg";
/// A 30 s, 30 fps media whose proxy lives in the job cache with a seeded
/// analysis report, so One Tap runs without launching FFmpeg.
fn seeded_media(root: &std::path::Path, id: u64, candidates: &str) -> MediaDescriptor {
    let scope = root.join("scope");
    std::fs::create_dir_all(scope.join("proxies")).unwrap();
    std::fs::create_dir_all(scope.join("analysis")).unwrap();
    let proxy = scope.join(format!("proxies/m{id}.mp4"));
    std::fs::write(&proxy, b"not decoded: the report is cached").unwrap();
    std::fs::write(
        scope.join(format!("analysis/m{id}.json")),
        format!(
            r#"{{"version":{},"frame_rate":{{"num":30,"den":1}},"frame_count":900,"samples":[],"candidates":[{candidates}]}}"#,
            aero_analysis::REPORT_VERSION
        ),
    )
    .unwrap();
    descriptor(id, Some(proxy))
}
fn descriptor(id: u64, proxy_path: Option<PathBuf>) -> MediaDescriptor {
    use aero_core::time::{Rational32, SrcTime};
    MediaDescriptor {
        id: MediaId(id),
        original_path: format!("original-{id}.mp4").into(),
        proxy_path,
        frame_rate: Rational32::new(30, 1),
        time_base: Rational32::new(1, 30_000),
        frame_count: 900,
        duration: SrcTime::new(900_000, Rational32::new(1, 30_000)),
        resolution: Resolution {
            width: 320,
            height: 180,
        },
        has_audio: false,
        dji_summary: None,
        srt_path: None,
    }
}
const THREE_SHOTS: &str = r#"{"source_in_frame":0,"source_out_frame":240,"score":800,"reasons":["a"]},
{"source_in_frame":300,"source_out_frame":540,"score":700,"reasons":["b"]},
{"source_in_frame":600,"source_out_frame":840,"score":600,"reasons":["c"]}"#;
fn one_tap_test_root(name: &str) -> PathBuf {
    let root = scoped_cache(std::env::temp_dir().join("aero-host-tests"), 0).join(name);
    std::fs::create_dir_all(&root).unwrap();
    root
}
fn run_one_tap(state: &AppState, rev: Rev, root: &std::path::Path, ffmpeg: &str) -> JobStatus {
    run_one_tap_with(state, rev, OneTapStyle::Cinematic, OneTapPacing::Balanced, 30, root, ffmpeg)
}
fn run_one_tap_with(
    state: &AppState,
    rev: Rev,
    style: OneTapStyle,
    pacing: OneTapPacing,
    seconds: u32,
    root: &std::path::Path,
    ffmpeg: &str,
) -> JobStatus {
    let noop: Emit = Arc::new(|_| {});
    let id = start_one_tap(
        state,
        rev,
        style,
        pacing,
        seconds,
        root.to_path_buf(),
        ffmpeg.into(),
        noop,
    )
    .unwrap();
    wait(state, id)
}
fn apply_edit_inner(state: &AppState, rev: Rev, request: EditRequest) -> Rev {
    let mut guard = state.project.lock().unwrap();
    let project = guard.as_mut().unwrap();
    let revision = project.session.apply(rev, request).unwrap();
    autosave(project).unwrap();
    revision
}
fn assert_untouched(state: &AppState, revision: Rev) {
    let s = get_state_inner(state).unwrap();
    assert!(s.timeline.clips.is_empty());
    assert_eq!(s.revision.revision, revision);
}
#[test]
fn one_tap_applies_one_undoable_revision_from_cached_analysis() {
    let root = one_tap_test_root("apply");
    let app = tauri::test::mock_app();
    app.manage(AppState::default());
    let state = app.state::<AppState>();
    project_new(state.clone(), FrameRate::Fps30, 320, 180).unwrap();
    let saved = root.join("project.json");
    project_save_as(state.clone(), saved.to_string_lossy().into_owned()).unwrap();
    let seeded = seeded_media(&root, 1, THREE_SHOTS);
    let report = root.join("scope/analysis/m1.json");
    let report_bytes = std::fs::read(&report).unwrap();
    register_media_dev(state.clone(), seeded).unwrap();
    // No proxy, and a proxy outside the job cache: both skipped, never analyzed.
    register_media_dev(state.clone(), descriptor(2, None)).unwrap();
    let outside = root.with_file_name("apply-outside.mp4");
    std::fs::write(&outside, b"x").unwrap();
    register_media_dev(state.clone(), descriptor(3, Some(outside.clone()))).unwrap();
    let submit = |rev, seconds| {
        start_one_tap(
            &state,
            rev,
            OneTapStyle::Cinematic,
            OneTapPacing::Balanced,
            seconds,
            root.clone(),
            NO_FFMPEG.into(),
            Arc::new(|_| {}),
        )
        .map(|_| ())
        .unwrap_err()
        .code
    };
    assert_eq!(submit(Rev(0), 0), "invalid_target");
    assert_eq!(submit(Rev(7), 30), "stale_revision");
    // A missing FFmpeg proves the cached report is used without launching it.
    let done = run_one_tap(&state, Rev(0), &root, NO_FFMPEG);
    assert_eq!(done.state, JobState::Done, "{done:?}");
    let completion = done.completion.unwrap();
    assert_eq!(completion.revision, Some(Rev(1)));
    let summary = completion.one_tap.unwrap();
    assert_eq!(
        (
            summary.target_frames,
            summary.achieved_frames,
            summary.clips
        ),
        (900, 720, 3)
    );
    assert_eq!(
        summary.shortfall_reason,
        Some(OneTapShortfall::InsufficientCandidates)
    );
    assert_eq!(summary.analyzed_media, vec![MediaId(1)]);
    assert_eq!(summary.skipped_media, vec![MediaId(2), MediaId(3)]);
    assert_eq!(std::fs::read(&report).unwrap(), report_bytes);
    let applied = get_state_inner(&state).unwrap();
    assert_eq!(applied.timeline.clips.len(), 3);
    assert_eq!(applied.revision.revision, Rev(1));
    assert!(!applied.dirty, "One Tap autosaves like a manual edit");
    let reopened = ProjectSession::open(&saved).unwrap();
    assert_eq!(reopened.timeline_view().unwrap(), applied.timeline);
    // Clips never exceed the target and are contiguous from zero.
    let last = applied.timeline.clips.last().unwrap();
    assert_eq!(
        last.sequence_start.0 + last.duration.0,
        720 * FrameRate::Fps30.frame_flicks()
    );
    // Only an empty timeline accepts One Tap.
    assert_eq!(submit(Rev(1), 30), "timeline_not_empty");
    assert_eq!(get_state_inner(&state).unwrap().revision.revision, Rev(1));
    // Generated clips are unprotected (automatic path); no frontend re-apply.
    assert!(applied.timeline.clips.iter().all(|c| !c.protected));
    // The whole plan is exactly one undo step.
    undo(state.clone(), Rev(1)).unwrap();
    assert_untouched(&state, Rev(2));
    redo(state.clone(), Rev(2)).unwrap();
    assert_eq!(get_state_inner(&state).unwrap().timeline, applied.timeline);
    // A manual edit of a generated clip protects exactly that clip, in one
    // undo action, and survives save/open (v2 file).
    let target = applied.timeline.clips[1].clone();
    let trimmed = apply_edit_inner(
        &state,
        Rev(3),
        EditRequest::Trim {
            clip_id: target.clip_id,
            edge: aero_core::command::Edge::Out,
            delta: aero_core::time::SeqTime(-FrameRate::Fps30.frame_flicks()),
        },
    );
    assert_eq!(trimmed, Rev(4));
    let manual = get_state_inner(&state).unwrap();
    let protected: Vec<_> = manual
        .timeline
        .clips
        .iter()
        .filter(|c| c.protected)
        .map(|c| c.clip_id)
        .collect();
    assert_eq!(protected, vec![target.clip_id], "only the edited clip");
    let file = std::fs::read_to_string(&saved).unwrap();
    assert!(
        file.replace(char::is_whitespace, "")
            .contains("\"format_version\":2"),
        "saved as v2"
    );
    let on_disk = ProjectSession::open(&saved).unwrap();
    assert_eq!(on_disk.timeline_view().unwrap(), manual.timeline);
    undo(state.clone(), Rev(4)).unwrap();
    let undone = get_state_inner(&state).unwrap();
    assert_eq!(undone.timeline.clips, applied.timeline.clips);
    assert!(undone.timeline.clips.iter().all(|c| !c.protected));
    redo(state.clone(), Rev(5)).unwrap();
    assert_eq!(get_state_inner(&state).unwrap().timeline, manual.timeline);
    std::fs::remove_file(outside).ok();
    std::fs::remove_dir_all(root).unwrap();
}
#[test]
fn one_tap_failures_and_concurrent_edits_leave_the_session_untouched() {
    let root = one_tap_test_root("failures");
    let app = tauri::test::mock_app();
    app.manage(AppState::default());
    let state = app.state::<AppState>();
    project_new(state.clone(), FrameRate::Fps30, 320, 180).unwrap();
    register_media_dev(state.clone(), descriptor(1, None)).unwrap();
    let failed = |code: &str, s: JobStatus| {
        assert_eq!(s.state, JobState::Failed, "{s:?}");
        assert_eq!(s.error.unwrap().code, code);
    };
    failed(
        "one_tap_no_media",
        run_one_tap(&state, Rev(0), &root, NO_FFMPEG),
    );
    // Analysis failure: nothing cached, nothing applied.
    let fresh = seeded_media(&root, 2, "");
    std::fs::remove_file(root.join("scope/analysis/m2.json")).unwrap();
    register_media_dev(state.clone(), fresh).unwrap();
    failed(
        "analysis_failed",
        run_one_tap(&state, Rev(0), &root, NO_FFMPEG),
    );
    assert!(!root.join("scope/analysis/m2.json").exists());
    assert_untouched(&state, Rev(0));
    // No usable candidates, then a malformed cached report (planner error).
    register_media_dev(state.clone(), seeded_media(&root, 2, "")).unwrap();
    failed(
        "one_tap_no_candidates",
        run_one_tap(&state, Rev(0), &root, NO_FFMPEG),
    );
    let beyond = r#"{"source_in_frame":0,"source_out_frame":901,"score":900,"reasons":[]}"#;
    register_media_dev(state.clone(), seeded_media(&root, 2, beyond)).unwrap();
    failed(
        "one_tap_failed",
        run_one_tap(&state, Rev(0), &root, NO_FFMPEG),
    );
    assert_untouched(&state, Rev(0));
    register_media_dev(state.clone(), seeded_media(&root, 2, THREE_SHOTS)).unwrap();
    // A manual edit while One Tap waits makes it stale, even once undone.
    let noop: Emit = Arc::new(|_| {});
    let release = barrier(&state.jobs);
    let stale = start_one_tap(
        &state,
        Rev(0),
        OneTapStyle::Highlight,
        OneTapPacing::Balanced,
        30,
        root.clone(),
        NO_FFMPEG.into(),
        noop.clone(),
    )
    .unwrap();
    apply_edit(
        state.clone(),
        Rev(0),
        EditRequest::Append {
            clip_id: ClipId(1),
            media_id: MediaId(2),
            source_in: ExactTime::new(0, 1).unwrap(),
            source_out: ExactTime::new(1, 1).unwrap(),
        },
    )
    .unwrap();
    undo(state.clone(), Rev(1)).unwrap();
    release.send(()).unwrap();
    failed("stale_revision", wait(&state, stale));
    assert_untouched(&state, Rev(2));
    // Media registered during analysis invalidates the snapshot.
    let release = barrier(&state.jobs);
    let changed = start_one_tap(
        &state,
        Rev(2),
        OneTapStyle::Highlight,
        OneTapPacing::Balanced,
        30,
        root.clone(),
        NO_FFMPEG.into(),
        noop,
    )
    .unwrap();
    register_media_dev(state.clone(), descriptor(3, None)).unwrap();
    release.send(()).unwrap();
    failed("media_changed", wait(&state, changed));
    assert_untouched(&state, Rev(2));
    // The same session still applies once nothing races it.
    assert_eq!(
        run_one_tap(&state, Rev(2), &root, NO_FFMPEG).state,
        JobState::Done
    );
    std::fs::remove_dir_all(root).unwrap();
}
#[test]
fn one_tap_cancel_and_close_never_apply() {
    let root = one_tap_test_root("cancel");
    let app = tauri::test::mock_app();
    app.manage(AppState::default());
    let state = app.state::<AppState>();
    project_new(state.clone(), FrameRate::Fps30, 320, 180).unwrap();
    let saved = root.join("project.json");
    project_save_as(state.clone(), saved.to_string_lossy().into_owned()).unwrap();
    register_media_dev(state.clone(), seeded_media(&root, 1, THREE_SHOTS)).unwrap();
    project_save(state.clone()).unwrap();
    let start = |emit: Emit| {
        start_one_tap(
            &state,
            Rev(0),
            OneTapStyle::Cinematic,
            OneTapPacing::Balanced,
            60,
            root.clone(),
            NO_FFMPEG.into(),
            emit,
        )
        .unwrap()
    };
    // Cancelled while queued.
    let release = barrier(&state.jobs);
    let queued = start(Arc::new(|_| {}));
    cancel_job(state.clone(), queued).unwrap();
    release.send(()).unwrap();
    assert_eq!(wait(&state, queued).state, JobState::Cancelled);
    assert_untouched(&state, Rev(0));
    // Cancelled and closed while running: holding the project lock keeps the
    // job before its apply step, so each case is deterministic.
    for close in [false, true] {
        let (running, rx) = mpsc::channel();
        let emit: Emit = Arc::new(move |s| {
            if s.state == JobState::Running {
                let _ = running.send(());
            }
        });
        let release = barrier(&state.jobs);
        let job = start(emit);
        let mut guard = state.project.lock().unwrap();
        release.send(()).unwrap();
        rx.recv_timeout(Duration::from_secs(5)).unwrap();
        if close {
            // Exactly `project_close`, performed under the held lock.
            state.jobs.cancel_all();
            *guard = None;
        } else {
            let mut entries = state.jobs.entries.lock().unwrap();
            Jobs::cancel_entry(entries.get_mut(&job).unwrap());
        }
        drop(guard);
        let status = wait(&state, job);
        assert_eq!(status.state, JobState::Cancelled, "{status:?}");
        assert!(status.completion.is_none());
        if !close {
            assert_untouched(&state, Rev(0));
        }
    }
    let release = barrier(&state.jobs);
    release.send(()).unwrap(); // drains the cancelled running work
    project_open(state.clone(), saved.to_string_lossy().into_owned()).unwrap();
    assert_untouched(&state, Rev(0));
    std::fs::remove_dir_all(root).unwrap();
}
#[test]
fn native_one_tap_analyzes_imported_proxies_and_reuses_the_cache() {
    let ffmpeg = ffmpeg_program();
    // Required acceptance: missing FFmpeg is a failure, never a reported pass.
    assert!(
        Command::new(&ffmpeg)
            .arg("-version")
            .output()
            .unwrap()
            .status
            .success()
    );
    let root = one_tap_test_root("native");
    let source = root.join("source/flight.mp4");
    std::fs::create_dir_all(source.parent().unwrap()).unwrap();
    let out = Command::new(&ffmpeg)
        .args([
            "-hide_banner",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=320x180:rate=30000/1001:duration=15",
            "-c:v",
            "mpeg4",
            "-q:v",
            "2",
        ])
        .arg(&source)
        .output()
        .unwrap();
    assert!(out.status.success(), "synthetic fixture generation failed");
    let app = tauri::test::mock_app();
    app.manage(AppState::default());
    let state = app.state::<AppState>();
    project_new(state.clone(), FrameRate::Fps29_97, 320, 180).unwrap();
    let cache = root.join("cache");
    let noop: Emit = Arc::new(|_| {});
    let import_id = start_import(
        &state,
        vec![source.to_string_lossy().into_owned()],
        cache.clone(),
        noop.clone(),
    )
    .unwrap();
    assert_eq!(wait(&state, import_id).state, JobState::Done);
    let media = get_state_inner(&state).unwrap().media;
    let proxy = media[0].proxy_path.clone().unwrap();
    let report = proxy
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("analysis")
        .join(proxy.file_stem().unwrap())
        .with_extension("json");
    let events = Arc::new(Mutex::new(Vec::<JobStatus>::new()));
    let recorded = events.clone();
    let emit: Emit = Arc::new(move |s| recorded.lock().unwrap().push(s.clone()));
    let first = start_one_tap(
        &state,
        Rev(0),
        OneTapStyle::Highlight,
        OneTapPacing::Balanced,
        10,
        cache.clone(),
        ffmpeg.clone(),
        emit,
    )
    .unwrap();
    let done = wait(&state, first);
    assert_eq!(done.state, JobState::Done, "{done:?}");
    let summary = done.completion.unwrap().one_tap.unwrap();
    assert!(summary.clips > 0 && summary.achieved_frames <= summary.target_frames);
    // 10 s on a 29.97 sequence floors to 299 frames.
    assert_eq!(summary.target_frames, 299);
    assert!(
        events
            .lock()
            .unwrap()
            .iter()
            .any(|s| s.id == first && s.percent.is_some())
    );
    let cached = std::fs::read(&report).unwrap();
    let applied = get_state_inner(&state).unwrap().timeline;
    undo(state.clone(), Rev(1)).unwrap();
    assert_untouched(&state, Rev(2));
    // Same proxy, same rate and frame count: the cache answers without FFmpeg.
    let again = run_one_tap_with(
        &state,
        Rev(2),
        OneTapStyle::Highlight,
        OneTapPacing::Balanced,
        10,
        &cache,
        NO_FFMPEG,
    );
    assert_eq!(again.state, JobState::Done, "{again:?}");
    assert_eq!(std::fs::read(&report).unwrap(), cached);
    assert_eq!(get_state_inner(&state).unwrap().timeline, applied);
    std::fs::remove_dir_all(root).unwrap();
}

const SHOT_D: &str = r#"{"source_in_frame":0,"source_out_frame":240,"score":950,"reasons":["d"]}"#;
fn start_regen(
    state: &AppState,
    rev: Rev,
    seconds: u32,
    root: &std::path::Path,
    ffmpeg: &str,
    emit: Emit,
) -> Result<u32, ApiError> {
    start_regeneration(
        state,
        rev,
        OneTapStyle::Cinematic,
        OneTapPacing::Balanced,
        seconds,
        RegenScope::EndOfTimeline,
        root.to_path_buf(),
        ffmpeg.into(),
        emit,
    )
}
fn run_regen(
    state: &AppState,
    rev: Rev,
    seconds: u32,
    root: &std::path::Path,
    ffmpeg: &str,
) -> JobStatus {
    let id = start_regen(state, rev, seconds, root, ffmpeg, Arc::new(|_| {})).unwrap();
    wait(state, id)
}
fn start_regen_unprotected(
    state: &AppState,
    rev: Rev,
    seconds: u32,
    root: &std::path::Path,
    ffmpeg: &str,
    emit: Emit,
) -> Result<u32, ApiError> {
    start_regeneration(
        state,
        rev,
        OneTapStyle::Cinematic,
        OneTapPacing::Balanced,
        seconds,
        RegenScope::AllUnprotectedParts,
        root.to_path_buf(),
        ffmpeg.into(),
        emit,
    )
}
fn run_regen_unprotected(
    state: &AppState,
    rev: Rev,
    seconds: u32,
    root: &std::path::Path,
    ffmpeg: &str,
) -> JobStatus {
    let id = start_regen_unprotected(state, rev, seconds, root, ffmpeg, Arc::new(|_| {})).unwrap();
    wait(state, id)
}
/// A saved 30 fps project holding media 1 and its 30 s One Tap timeline (3 clips, Rev 1).
fn regen_project<'a>(
    app: &'a tauri::App<tauri::test::MockRuntime>,
    root: &std::path::Path,
) -> (State<'a, AppState>, PathBuf) {
    app.manage(AppState::default());
    let state = app.state::<AppState>();
    project_new(state.clone(), FrameRate::Fps30, 320, 180).unwrap();
    let saved = root.join("project.json");
    project_save_as(state.clone(), saved.to_string_lossy().into_owned()).unwrap();
    register_media_dev(state.clone(), seeded_media(root, 1, THREE_SHOTS)).unwrap();
    let done = run_one_tap(&state, Rev(0), root, NO_FFMPEG);
    assert_eq!(done.state, JobState::Done, "{done:?}");
    (state, saved)
}
fn protect_clip(state: &AppState, rev: Rev, clip_id: ClipId) -> Rev {
    apply_edit_inner(
        state,
        rev,
        EditRequest::SetProtected {
            clip_id,
            protected: true,
        },
    )
}
fn assert_unchanged(state: &AppState, before: &ProjectState) {
    let now = get_state_inner(state).unwrap();
    assert_eq!(now.timeline, before.timeline);
    assert_eq!(now.revision, before.revision);
}
#[test]
fn regenerate_tail_replaces_only_the_tail_in_one_undo_step() {
    let root = one_tap_test_root("regen-apply");
    let app = tauri::test::mock_app();
    let (state, saved) = regen_project(&app, &root);
    let generated = get_state_inner(&state).unwrap();
    let ids: Vec<_> = generated.timeline.clips.iter().map(|c| c.clip_id).collect();
    assert_eq!(ids.len(), 3);
    // A manual protect freezes the prefix through clip 2; a better shot appears.
    assert_eq!(protect_clip(&state, Rev(1), ids[1]), Rev(2));
    register_media_dev(state.clone(), seeded_media(&root, 2, SHOT_D)).unwrap();
    let before = get_state_inner(&state).unwrap();
    let done = run_regen(&state, Rev(2), 30, &root, NO_FFMPEG);
    assert_eq!(done.state, JobState::Done, "{done:?}");
    assert_eq!(done.kind, JobKind::Regenerate);
    let completion = done.completion.unwrap();
    assert!(completion.one_tap.is_none());
    assert_eq!(completion.revision, Some(Rev(3)));
    let summary = completion.regeneration.unwrap();
    assert!(summary.changed);
    assert_eq!((summary.anchor_frames, summary.target_frames), (480, 900));
    assert_eq!((summary.deleted_clips, summary.added_clips), (1, 2));
    // The 420-frame tail is filled exactly: no shortfall.
    assert_eq!(
        (summary.achieved_frames, summary.shortfall_frames),
        (900, 0)
    );
    assert_eq!(summary.shortfall_reason, None);
    assert_eq!(summary.anchor, ExactTime::new(16, 1).unwrap());
    assert_eq!(summary.analyzed_media, vec![MediaId(1), MediaId(2)]);
    let after = get_state_inner(&state).unwrap();
    assert_eq!(after.revision.revision, Rev(3));
    assert!(!after.dirty, "regeneration autosaves like a manual edit");
    // The protected prefix is untouched; the tail is a new clip from media 2.
    assert_eq!(after.timeline.clips[..2], before.timeline.clips[..2]);
    assert_eq!(after.timeline.clips.len(), 4);
    assert!(
        after.timeline.clips[2..]
            .iter()
            .any(|c| c.media_id == MediaId(2))
    );
    assert!(
        after.timeline.clips[2..]
            .iter()
            .all(|c| c.clip_id.0 > ids[2].0 && !c.protected)
    );
    assert_eq!(
        after
            .timeline
            .clips
            .iter()
            .filter(|c| c.protected)
            .map(|c| c.clip_id)
            .collect::<Vec<_>>(),
        vec![ids[1]]
    );
    assert_eq!(
        ProjectSession::open(&saved)
            .unwrap()
            .timeline_view()
            .unwrap(),
        after.timeline
    );
    // The whole regeneration is exactly one undo step.
    undo(state.clone(), Rev(3)).unwrap();
    assert_eq!(get_state_inner(&state).unwrap().timeline, before.timeline);
    redo(state.clone(), Rev(4)).unwrap();
    assert_eq!(get_state_inner(&state).unwrap().timeline, after.timeline);
    // A longer target exceeds the supply: an exact, honest shortfall, never padded.
    let r = get_state_inner(&state).unwrap().revision.revision;
    let longer = run_regen(&state, r, 60, &root, NO_FFMPEG);
    assert_eq!(longer.state, JobState::Done, "{longer:?}");
    let longer = longer.completion.unwrap().regeneration.unwrap();
    assert!(longer.changed && longer.target_frames == 1800);
    assert_eq!(longer.anchor_frames, 480);
    assert!(longer.achieved_frames < 1800 && longer.achieved_frames > 480);
    assert_eq!(
        longer.shortfall_frames,
        longer.target_frames - longer.achieved_frames
    );
    assert_eq!(
        longer.shortfall,
        ExactTime::new(i128::from(longer.shortfall_frames), 30).unwrap()
    );
    assert_eq!(
        longer.shortfall_reason,
        Some(RegenShortfallReason::InsufficientCandidates)
    );
    let grown = get_state_inner(&state).unwrap();
    assert_eq!(grown.timeline.clips[..2], before.timeline.clips[..2]);
    // An up-to-date tail is a no-op: no revision, no save, same timeline.
    let current = grown;
    let again = run_regen(&state, current.revision.revision, 60, &root, NO_FFMPEG);
    assert_eq!(again.state, JobState::Done, "{again:?}");
    let noop = again.completion.unwrap();
    assert_eq!(noop.revision, Some(current.revision.revision));
    let noop = noop.regeneration.unwrap();
    assert!(!noop.changed);
    assert_eq!((noop.deleted_clips, noop.added_clips), (0, 0));
    assert_unchanged(&state, &current);
    std::fs::remove_dir_all(root).unwrap();
}
#[test]
fn regenerate_tail_keeps_pins_and_never_use_rules() {
    use aero_core::{
        model::{SourceRuleKind, V1},
        time::{SeqRange, SeqTime},
    };
    let root = one_tap_test_root("regen-rules");
    let app = tauri::test::mock_app();
    let (state, _) = regen_project(&app, &root);
    let first = get_state_inner(&state).unwrap().timeline.clips[0].clone();
    // Pin the first clip's range (freezes it) and ban the 20 s..28 s source window.
    let r = apply_edit_inner(
        &state,
        Rev(1),
        EditRequest::SetPinnedRange {
            track_id: V1,
            range: SeqRange::new(
                SeqTime(first.sequence_start.0),
                SeqTime(first.sequence_start.0 + first.duration.0),
            ),
            pinned: true,
        },
    );
    let r = apply_edit_inner(
        &state,
        r,
        EditRequest::SetSourceRule {
            kind: SourceRuleKind::NeverUse,
            media_id: MediaId(1),
            source_in: ExactTime::new(20, 1).unwrap(),
            source_out: ExactTime::new(28, 1).unwrap(),
            enabled: true,
        },
    );
    let done = run_regen(&state, r, 30, &root, NO_FFMPEG);
    assert_eq!(done.state, JobState::Done, "{done:?}");
    let summary = done.completion.unwrap().regeneration.unwrap();
    assert!(summary.changed);
    let after = get_state_inner(&state).unwrap().timeline;
    assert_eq!(after.clips[0], first, "pinned clip is frozen");
    // Source times are exact rationals: compare by cross-multiplication.
    let le = |a: ExactTime, b: ExactTime| a.num * b.den <= b.num * a.den;
    let (lo, hi) = (
        ExactTime::new(20, 1).unwrap(),
        ExactTime::new(28, 1).unwrap(),
    );
    assert!(
        after
            .clips
            .iter()
            .skip(1)
            .all(|c| c.media_id != MediaId(1) || le(c.source_out, lo) || le(hi, c.source_in))
    );
    std::fs::remove_dir_all(root).unwrap();
}
#[test]
fn regenerate_tail_failures_and_concurrent_changes_leave_the_session_untouched() {
    let root = one_tap_test_root("regen-failures");
    let app = tauri::test::mock_app();
    let (state, _) = regen_project(&app, &root);
    let failed = |code: &str, s: JobStatus| {
        assert_eq!(s.state, JobState::Failed, "{s:?}");
        assert_eq!(s.error.unwrap().code, code);
    };
    let before = get_state_inner(&state).unwrap();
    let submit = |rev, seconds| {
        start_regen(&state, rev, seconds, &root, NO_FFMPEG, Arc::new(|_| {}))
            .map(|_| ())
            .unwrap_err()
            .code
    };
    assert_eq!(submit(Rev(1), 0), "invalid_target");
    assert_eq!(submit(Rev(7), 30), "stale_revision");
    // A rule change while regeneration waits makes it stale.
    let release = barrier(&state.jobs);
    let stale = start_regen(&state, Rev(1), 30, &root, NO_FFMPEG, Arc::new(|_| {})).unwrap();
    let r = protect_clip(&state, Rev(1), before.timeline.clips[0].clip_id);
    release.send(()).unwrap();
    failed("stale_revision", wait(&state, stale));
    // Media registered during analysis invalidates the snapshot.
    let release = barrier(&state.jobs);
    let changed = start_regen(&state, r, 30, &root, NO_FFMPEG, Arc::new(|_| {})).unwrap();
    register_media_dev(state.clone(), descriptor(3, None)).unwrap();
    release.send(()).unwrap();
    failed("media_changed", wait(&state, changed));
    let protected = get_state_inner(&state).unwrap();
    assert_eq!(protected.revision.revision, r);
    // Target shorter than the protected prefix.
    let last = protected.timeline.clips[2].clip_id;
    let r = protect_clip(&state, r, last);
    let frozen = get_state_inner(&state).unwrap();
    failed(
        "regen_target_too_short",
        run_regen(&state, r, 10, &root, NO_FFMPEG),
    );
    assert_unchanged(&state, &frozen);
    // Analysis failure: nothing cached, nothing applied.
    let fresh = seeded_media(&root, 4, "");
    std::fs::remove_file(root.join("scope/analysis/m4.json")).unwrap();
    register_media_dev(state.clone(), fresh).unwrap();
    failed(
        "analysis_failed",
        run_regen(&state, r, 30, &root, NO_FFMPEG),
    );
    assert_unchanged(&state, &frozen);
    std::fs::remove_dir_all(root).unwrap();
}
#[test]
fn regenerate_tail_without_valid_media_keeps_the_existing_tail() {
    let root = one_tap_test_root("regen-novalid");
    let app = tauri::test::mock_app();
    let (state, _) = regen_project(&app, &root);
    // Ban all of media 1: no candidate remains, so the old tail must survive.
    let r = apply_edit_inner(
        &state,
        Rev(1),
        EditRequest::SetSourceRule {
            kind: aero_core::model::SourceRuleKind::NeverUse,
            media_id: MediaId(1),
            source_in: ExactTime::new(0, 1).unwrap(),
            source_out: ExactTime::new(30, 1).unwrap(),
            enabled: true,
        },
    );
    let before = get_state_inner(&state).unwrap();
    let status = run_regen(&state, r, 30, &root, NO_FFMPEG);
    assert_eq!(status.state, JobState::Failed, "{status:?}");
    assert_eq!(status.error.unwrap().code, "regen_no_candidates");
    assert!(status.completion.is_none());
    assert_unchanged(&state, &before);
    assert_eq!(before.timeline.clips.len(), 3);
    // A project whose media has no proxy has nothing to analyze.
    register_media_dev(state.clone(), descriptor(9, None)).unwrap();
    std::fs::remove_dir_all(root.join("scope")).unwrap();
    let missing = run_regen(&state, r, 30, &root, NO_FFMPEG);
    assert_eq!(missing.state, JobState::Failed, "{missing:?}");
    assert_eq!(missing.error.unwrap().code, "one_tap_no_media");
    assert_unchanged(&state, &before);
    std::fs::remove_dir_all(root).unwrap();
}
#[test]
fn regenerate_tail_cancel_and_close_never_apply() {
    let root = one_tap_test_root("regen-cancel");
    let app = tauri::test::mock_app();
    let (state, saved) = regen_project(&app, &root);
    let r = protect_clip(
        &state,
        Rev(1),
        get_state_inner(&state).unwrap().timeline.clips[0].clip_id,
    );
    register_media_dev(state.clone(), seeded_media(&root, 2, SHOT_D)).unwrap();
    project_save(state.clone()).unwrap();
    let before = get_state_inner(&state).unwrap();
    let start = |emit: Emit| start_regen(&state, r, 30, &root, NO_FFMPEG, emit).unwrap();
    // Cancelled while queued.
    let release = barrier(&state.jobs);
    let queued = start(Arc::new(|_| {}));
    cancel_job(state.clone(), queued).unwrap();
    release.send(()).unwrap();
    assert_eq!(wait(&state, queued).state, JobState::Cancelled);
    assert_unchanged(&state, &before);
    // Cancelled and closed while running: holding the project lock keeps the
    // job before its apply step, so each case is deterministic.
    for close in [false, true] {
        let (running, rx) = mpsc::channel();
        let emit: Emit = Arc::new(move |s| {
            if s.state == JobState::Running {
                let _ = running.send(());
            }
        });
        let release = barrier(&state.jobs);
        let job = start(emit);
        let mut guard = state.project.lock().unwrap();
        release.send(()).unwrap();
        rx.recv_timeout(Duration::from_secs(5)).unwrap();
        if close {
            state.jobs.cancel_all();
            *guard = None;
        } else {
            let mut entries = state.jobs.entries.lock().unwrap();
            Jobs::cancel_entry(entries.get_mut(&job).unwrap());
        }
        drop(guard);
        let status = wait(&state, job);
        assert_eq!(status.state, JobState::Cancelled, "{status:?}");
        assert!(status.completion.is_none());
        if !close {
            assert_unchanged(&state, &before);
        }
    }
    let release = barrier(&state.jobs);
    release.send(()).unwrap(); // drains the cancelled running work
    project_open(state.clone(), saved.to_string_lossy().into_owned()).unwrap();
    assert_eq!(
        get_state_inner(&state).unwrap().timeline,
        before.timeline,
        "a closed session never applied the tail"
    );
    std::fs::remove_dir_all(root).unwrap();
}
#[test]
fn native_regenerate_tail_reuses_cached_analysis_and_keeps_the_protected_prefix() {
    let ffmpeg = ffmpeg_program();
    // Required acceptance: missing FFmpeg is a failure, never a reported pass.
    assert!(
        Command::new(&ffmpeg)
            .arg("-version")
            .output()
            .unwrap()
            .status
            .success()
    );
    let root = one_tap_test_root("regen-native");
    let source = root.join("source/flight.mp4");
    std::fs::create_dir_all(source.parent().unwrap()).unwrap();
    let out = Command::new(&ffmpeg)
        .args([
            "-hide_banner",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=320x180:rate=30000/1001:duration=15",
            "-c:v",
            "mpeg4",
            "-q:v",
            "2",
        ])
        .arg(&source)
        .output()
        .unwrap();
    assert!(out.status.success(), "synthetic fixture generation failed");
    let app = tauri::test::mock_app();
    app.manage(AppState::default());
    let state = app.state::<AppState>();
    project_new(state.clone(), FrameRate::Fps29_97, 320, 180).unwrap();
    let cache = root.join("cache");
    let noop: Emit = Arc::new(|_| {});
    let import_id = start_import(
        &state,
        vec![source.to_string_lossy().into_owned()],
        cache.clone(),
        noop.clone(),
    )
    .unwrap();
    assert_eq!(wait(&state, import_id).state, JobState::Done);
    let one_tap = run_one_tap_with(
        &state,
        Rev(0),
        OneTapStyle::Highlight,
        OneTapPacing::Balanced,
        10,
        &cache,
        ffmpeg.to_str().unwrap(),
    );
    assert_eq!(one_tap.state, JobState::Done, "{one_tap:?}");
    let generated = get_state_inner(&state).unwrap();
    assert!(
        generated.timeline.clips.len() >= 2,
        "{:?}",
        generated.timeline
    );
    let proxy = generated.media[0].proxy_path.clone().unwrap();
    let report = proxy
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("analysis")
        .join(proxy.file_stem().unwrap())
        .with_extension("json");
    let cached = std::fs::read(&report).unwrap();
    // Manually protect the first clip, then regenerate a longer tail with no FFmpeg.
    let first = generated.timeline.clips[0].clone();
    let r = protect_clip(&state, Rev(1), first.clip_id);
    let before = get_state_inner(&state).unwrap();
    let id = start_regeneration(
        &state,
        r,
        OneTapStyle::Highlight,
        OneTapPacing::Balanced,
        12,
        RegenScope::EndOfTimeline,
        cache.clone(),
        NO_FFMPEG.into(),
        noop,
    )
    .unwrap();
    let done = wait(&state, id);
    assert_eq!(done.state, JobState::Done, "{done:?}");
    let summary = done.completion.unwrap().regeneration.unwrap();
    assert_eq!(summary.target_frames, 359);
    assert_eq!(summary.analyzed_media, vec![before.media[0].id]);
    assert_eq!(std::fs::read(&report).unwrap(), cached);
    let after = get_state_inner(&state).unwrap();
    assert_eq!(after.timeline.clips[0], before.timeline.clips[0]);
    assert!(after.timeline.clips[0].protected);
    assert!(after.timeline.clips.iter().skip(1).all(|c| !c.protected));
    let end = after
        .timeline
        .clips
        .last()
        .map_or(0, |c| c.sequence_start.0 + c.duration.0);
    assert!(end <= 359 * FrameRate::Fps29_97.frame_flicks());
    if summary.changed {
        undo(state.clone(), after.revision.revision).unwrap();
        assert_eq!(get_state_inner(&state).unwrap().timeline, before.timeline);
    }
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn regenerate_unprotected_replaces_gaps_and_tail_keeping_anchors_and_positions_in_one_undo_step() {
    let root = one_tap_test_root("unprot-apply");
    let app = tauri::test::mock_app();
    let (state, saved) = regen_project(&app, &root);
    let generated = get_state_inner(&state).unwrap();
    let ids: Vec<_> = generated.timeline.clips.iter().map(|c| c.clip_id).collect();
    assert_eq!(ids.len(), 3);

    // Setup 4 clips on timeline (frames at 30 fps):
    // Clip 0: 0..240 (unprotected prefix before first anchor)
    // Clip 1: 240..480 (first anchor, protected)
    // Clip 2: 480..540 (unprotected interior gap, 60 frames)
    // Clip 3: 540..720 (second anchor, 180 frames, protected)
    // The empty tail 720..900 is filled up to the 30 s target.
    let ff = FrameRate::Fps30.frame_flicks();
    let r = apply_edit_inner(
        &state,
        Rev(1),
        EditRequest::Trim {
            clip_id: ids[2],
            edge: aero_core::command::Edge::Out,
            delta: aero_core::time::SeqTime(-180 * ff),
        },
    );
    // A fresh id for the appended second anchor, never one One Tap already used.
    let anchor_id = ClipId(ids.iter().map(|c| c.0).max().unwrap() + 1);
    let r = apply_edit_inner(
        &state,
        r,
        EditRequest::Append {
            clip_id: anchor_id,
            media_id: MediaId(1),
            source_in: ExactTime::new(0, 1).unwrap(),
            source_out: ExactTime::new(6, 1).unwrap(),
        },
    );
    // Human edits protect what they touch: the appended clip is already the
    // second anchor, and the trimmed gap clip must be released again.
    let r = apply_edit_inner(
        &state,
        r,
        EditRequest::SetProtected {
            clip_id: ids[2],
            protected: false,
        },
    );
    let r = protect_clip(&state, r, ids[1]);

    // Register media 2 with SHOT_D (240 frames, score 950).
    register_media_dev(state.clone(), seeded_media(&root, 2, SHOT_D)).unwrap();
    let before = get_state_inner(&state).unwrap();
    assert_eq!(before.timeline.clips.len(), 4);
    let unprot_prefix = before.timeline.clips[0].clone();
    let anchor_1 = before.timeline.clips[1].clone();
    let anchor_2 = before.timeline.clips[3].clone();
    assert!(!unprot_prefix.protected);
    assert!(anchor_1.protected);
    assert!(anchor_2.protected);

    // Run unprotected regeneration for 30 seconds target.
    let done = run_regen_unprotected(&state, r, 30, &root, NO_FFMPEG);
    assert_eq!(done.state, JobState::Done, "{done:?}");
    assert_eq!(done.kind, JobKind::Regenerate);
    let completion = done.completion.unwrap();
    let expected_rev = Rev(r.0 + 1);
    assert_eq!(completion.revision, Some(expected_rev));

    let summary = completion.regeneration.unwrap();
    assert_eq!(summary.scope, RegenScope::AllUnprotectedParts);
    assert!(summary.changed);
    assert_eq!(summary.gaps_filled, 1);
    // Anchor frames is the sum of anchors (clip 1 = 240 frames, clip 3 = 180 frames: sum = 420 frames).
    assert_eq!(summary.anchor_frames, 420);
    assert_eq!(summary.target_frames, 900);
    assert_eq!(summary.achieved_frames, 900);
    assert_eq!(summary.shortfall_frames, 0);
    assert_eq!(summary.shortfall_reason, None);
    // The gap clip is replaced (1 deleted, 1 added) and one tail clip is added.
    assert_eq!((summary.deleted_clips, summary.added_clips), (1, 2));

    let after = get_state_inner(&state).unwrap();
    assert_eq!(after.revision.revision, expected_rev);
    assert!(!after.dirty, "regeneration autosaves");

    // Unprotected clip before first anchor is completely untouched.
    assert_eq!(
        after.timeline.clips[0], unprot_prefix,
        "prefix before first anchor is untouched"
    );
    // Anchors clip 1 and clip 3 are completely untouched and at exact positions.
    assert_eq!(
        after.timeline.clips[1], anchor_1,
        "first anchor is untouched"
    );
    assert_eq!(
        after.timeline.clips[3], anchor_2,
        "second anchor is untouched"
    );
    // Interior gap clip 2 was replaced by new clip from media 2.
    assert_ne!(after.timeline.clips[2].clip_id, ids[2]);
    assert_eq!(after.timeline.clips[2].media_id, MediaId(2));
    assert_eq!(
        after.timeline.clips[2].sequence_start,
        before.timeline.clips[2].sequence_start
    );
    assert_eq!(
        after.timeline.clips[2].duration,
        before.timeline.clips[2].duration
    );

    // The tail fills 720..900 exactly, and no new clip reuses source frames.
    assert_eq!(after.timeline.clips.len(), 5);
    let tail = &after.timeline.clips[4];
    assert_eq!(tail.sequence_start.0, 720 * ff);
    assert_eq!(tail.sequence_start.0 + tail.duration.0, 900 * ff);
    let (gap, tail) = (&after.timeline.clips[2], &after.timeline.clips[4]);
    assert!(
        gap.media_id != tail.media_id
            || gap.source_out.cmp_exact(tail.source_in).unwrap().is_le()
            || tail.source_out.cmp_exact(gap.source_in).unwrap().is_le(),
        "gap and tail never share source frames: {gap:?} {tail:?}"
    );

    assert_eq!(
        ProjectSession::open(&saved)
            .unwrap()
            .timeline_view()
            .unwrap(),
        after.timeline
    );

    // Exactly one undo reverts all changes back to before state.
    undo(state.clone(), expected_rev).unwrap();
    assert_eq!(get_state_inner(&state).unwrap().timeline, before.timeline);
    redo(state.clone(), Rev(expected_rev.0 + 1)).unwrap();
    assert_eq!(get_state_inner(&state).unwrap().timeline, after.timeline);

    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn regenerate_unprotected_unfillable_gap_fails_atomically_leaving_session_unchanged() {
    let root = one_tap_test_root("unprot-unfillable");
    let app = tauri::test::mock_app();
    let (state, _) = regen_project(&app, &root);
    let ids: Vec<_> = get_state_inner(&state)
        .unwrap()
        .timeline
        .clips
        .iter()
        .map(|c| c.clip_id)
        .collect();
    let r = protect_clip(&state, Rev(1), ids[0]);
    let r = protect_clip(&state, r, ids[2]);
    // Ban media 1 from 0 to 30s. Since media 1 was the only media, no candidate can fill the 240 frame gap!
    let r = apply_edit_inner(
        &state,
        r,
        EditRequest::SetSourceRule {
            kind: aero_core::model::SourceRuleKind::NeverUse,
            media_id: MediaId(1),
            source_in: ExactTime::new(0, 1).unwrap(),
            source_out: ExactTime::new(30, 1).unwrap(),
            enabled: true,
        },
    );
    let before = get_state_inner(&state).unwrap();
    let status = run_regen_unprotected(&state, r, 30, &root, NO_FFMPEG);
    assert_eq!(status.state, JobState::Failed, "{status:?}");
    assert_eq!(status.error.unwrap().code, "regen_gap_unfillable");
    assert!(status.completion.is_none());
    assert_unchanged(&state, &before);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn regenerate_unprotected_stale_cancel_and_close_never_apply() {
    let root = one_tap_test_root("unprot-cancel");
    let app = tauri::test::mock_app();
    let (state, saved) = regen_project(&app, &root);
    let ids: Vec<_> = get_state_inner(&state)
        .unwrap()
        .timeline
        .clips
        .iter()
        .map(|c| c.clip_id)
        .collect();
    let r = protect_clip(&state, Rev(1), ids[0]);
    let r = protect_clip(&state, r, ids[2]);
    register_media_dev(state.clone(), seeded_media(&root, 2, SHOT_D)).unwrap();
    project_save(state.clone()).unwrap();
    let before = get_state_inner(&state).unwrap();

    // 1. Stale revision submission fails immediately
    let stale_err =
        start_regen_unprotected(&state, Rev(99), 30, &root, NO_FFMPEG, Arc::new(|_| {}))
            .unwrap_err();
    assert_eq!(stale_err.code, "stale_revision");
    assert_unchanged(&state, &before);

    // 2. Cancelled while queued
    let release = barrier(&state.jobs);
    let queued =
        start_regen_unprotected(&state, r, 30, &root, NO_FFMPEG, Arc::new(|_| {})).unwrap();
    cancel_job(state.clone(), queued).unwrap();
    release.send(()).unwrap();
    assert_eq!(wait(&state, queued).state, JobState::Cancelled);
    assert_unchanged(&state, &before);

    // 3. Cancelled and closed while running
    for close in [false, true] {
        let (running, rx) = mpsc::channel();
        let emit: Emit = Arc::new(move |s| {
            if s.state == JobState::Running {
                let _ = running.send(());
            }
        });
        let release = barrier(&state.jobs);
        let job = start_regen_unprotected(&state, r, 30, &root, NO_FFMPEG, emit).unwrap();
        let mut guard = state.project.lock().unwrap();
        release.send(()).unwrap();
        rx.recv_timeout(Duration::from_secs(5)).unwrap();
        if close {
            state.jobs.cancel_all();
            *guard = None;
        } else {
            let mut entries = state.jobs.entries.lock().unwrap();
            Jobs::cancel_entry(entries.get_mut(&job).unwrap());
        }
        drop(guard);
        let status = wait(&state, job);
        assert_eq!(status.state, JobState::Cancelled, "{status:?}");
        assert!(status.completion.is_none());
        if !close {
            assert_unchanged(&state, &before);
        }
    }
    let release = barrier(&state.jobs);
    release.send(()).unwrap();
    project_open(state.clone(), saved.to_string_lossy().into_owned()).unwrap();
    assert_eq!(
        get_state_inner(&state).unwrap().timeline,
        before.timeline,
        "a closed session never applied unprotected regen"
    );
    std::fs::remove_dir_all(root).unwrap();
}
