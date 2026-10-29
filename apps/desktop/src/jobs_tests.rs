use super::*;
use aero_core::{ids::ClipId, source::ExactTime};
use std::{process::Command, sync::mpsc, thread, time::Duration};

fn wait(state: &AppState, id: u32) -> JobStatus {
    wait_for(state, id, Duration::from_secs(120))
}
fn wait_for(state: &AppState, id: u32, limit: Duration) -> JobStatus {
    let deadline = Instant::now() + limit;
    loop {
        let s = state.jobs.entries.lock().unwrap()[&id].status.clone();
        if matches!(
            s.state,
            JobState::Done | JobState::Failed | JobState::Cancelled
        ) {
            return s;
        }
        assert!(
            Instant::now() < deadline,
            "job timed out: {}",
            brief("still unfinished", &s)
        );
        thread::sleep(Duration::from_millis(10));
    }
}
/// Privacy-preserving diagnostic: job state and the stable error code only; never the raw
/// `ApiError`, whose messages can embed filesystem paths from e.g. `SessionError::Io`.
fn brief(phase: &str, status: &JobStatus) -> String {
    format!(
        "{phase}: state {:?} (code {:?})",
        status.state,
        status.error.as_ref().map(|e| e.code.as_str())
    )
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

/// A0.6 opt-in acceptance on real DJI Mini 3 4K29.97 originals through the native job APIs.
///
/// Set `AERO_REAL_FLIGHT_MEDIA` to one or more clip paths (OS path-list separator) and run on
/// Windows with FFmpeg/ffprobe available (`AERO_FFMPEG`/`AERO_FFPROBE` or PATH):
/// `cargo test -p aerodirector --locked -- jobs::tests::real_flight_import_edit_reopen_preview_and_exports --exact --ignored --nocapture`
///
/// Sources are only read. Project, cache and exports go to a new temporary directory, and the
/// printed facts never include paths. Interactive GUI behaviour is not covered.
#[test]
#[ignore = "needs owner footage; set AERO_REAL_FLIGHT_MEDIA and run explicitly"]
fn real_flight_import_edit_reopen_preview_and_exports() {
    use aero_core::{
        command::Edge,
        time::{Rational32, SeqTime},
    };
    use std::{collections::BTreeSet, path::Path};
    const NTSC30: Rational32 = Rational32::new(30_000, 1001);
    const LONG: Duration = Duration::from_secs(30 * 60);
    const SEGMENT: u64 = 450; // 15.015 s per appended segment, six segments.

    let configured = std::env::var_os("AERO_REAL_FLIGHT_MEDIA")
        .expect("AERO_REAL_FLIGHT_MEDIA must list the real 4K29.97 clips to import");
    let sources: Vec<PathBuf> = std::env::split_paths(&configured)
        .filter(|p| !p.as_os_str().is_empty())
        .collect();
    assert!(!sources.is_empty(), "AERO_REAL_FLIGHT_MEDIA lists no clip");
    for (i, source) in sources.iter().enumerate() {
        assert!(source.is_file(), "configured clip #{i} is not a file");
    }
    // Explicit selection with missing tools is a failure, never a skipped pass.
    for (var, name) in [("AERO_FFMPEG", "ffmpeg"), ("AERO_FFPROBE", "ffprobe")] {
        let tool = std::env::var_os(var).unwrap_or_else(|| name.into());
        let ok = Command::new(tool)
            .arg("-version")
            .output()
            .is_ok_and(|o| o.status.success());
        assert!(ok, "{name} is required for the real-flight acceptance");
    }
    let canonical = |p: &Path| {
        std::fs::canonicalize(p)
            .unwrap_or_else(|_| panic!("canonicalizing a configured source failed"))
    };
    let originals: BTreeSet<PathBuf> = sources.iter().map(|p| canonical(p)).collect();
    let source_dirs: BTreeSet<PathBuf> = originals
        .iter()
        .map(|p| p.parent().unwrap().to_path_buf())
        .collect();
    let listing = |dirs: &BTreeSet<PathBuf>| {
        dirs.iter()
            .flat_map(|d| {
                std::fs::read_dir(d)
                    .unwrap_or_else(|_| panic!("cannot list a configured source directory"))
                    .map(|e| e.unwrap().path())
            })
            .collect::<BTreeSet<_>>()
    };
    let fingerprints_before: Vec<_> = originals.iter().map(|p| fingerprint(p)).collect();
    let listing_before = listing(&source_dirs);

    let root = scoped_cache(std::env::temp_dir().join("aero-real-flight"), 0);
    assert!(!root.exists(), "work directory must be new");
    // Test-owned output is cleaned on panic too; the guard never masks the test result.
    let cleanup = CleanupGuard(root.clone());
    std::fs::create_dir_all(root.join("project")).unwrap();
    let cache = root.join("cache");
    let app = tauri::test::mock_app();
    app.manage(AppState::default());
    let state = app.state::<AppState>();
    project_new(state.clone(), FrameRate::Fps29_97, 3840, 2160).unwrap();
    let emit: Emit = Arc::new(|_| {});

    let import_id = start_import(
        &state,
        sources
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect(),
        cache.clone(),
        emit.clone(),
    )
    .unwrap();
    let imported = wait_for(&state, import_id, LONG);
    assert_eq!(
        imported.state,
        JobState::Done,
        "{}",
        brief("import", &imported)
    );
    let import_done = imported.completion.unwrap();
    assert_eq!(import_done.imported.len(), sources.len());
    assert_eq!(import_done.thumbnails.len(), sources.len());
    let snapshot = get_state(state.clone()).unwrap();
    let media = snapshot.media.clone();
    assert_eq!(media.len(), sources.len());
    let cache_root = canonical(&cache);
    for m in &media {
        assert!(
            originals.contains(&canonical(&m.original_path)),
            "media must reference a configured original"
        );
        assert_eq!(
            (m.frame_rate, m.resolution.width, m.resolution.height),
            (NTSC30, 3840, 2160),
            "A0.6 requires raw 4K29.97 originals"
        );
        let original = probe(&m.original_path);
        assert_eq!(
            (
                original.frame_rate,
                original.time_base,
                original.frame_count
            ),
            (m.frame_rate, m.time_base, m.frame_count)
        );
        let proxy = m.proxy_path.as_ref().expect("import must create a proxy");
        assert!(
            canonical(proxy).starts_with(&cache_root),
            "proxy escaped the test cache"
        );
        let proxy_facts = probe(proxy);
        assert_eq!(
            (proxy_facts.frame_rate, proxy_facts.frame_count),
            (m.frame_rate, m.frame_count),
            "proxy must map frame-for-frame to its original"
        );
    }
    for t in &snapshot.thumbnails {
        assert!(canonical(Path::new(&t.path)).starts_with(&cache_root));
    }

    // Rough cut: six 450-frame segments spread round-robin over the imported clips.
    let frame = FrameRate::Fps29_97.frame_flicks();
    let at = |frames: u64| ExactTime::new(i128::from(frames) * 1001, 30_000).unwrap();
    let per_media = 6u64.div_ceil(media.len() as u64);
    let appends = (0..6u64)
        .map(|i| {
            let m = &media[(i % media.len() as u64) as usize];
            let stride = m.frame_count / per_media;
            assert!(
                stride >= SEGMENT,
                "configured footage is too short for a 90 s edit"
            );
            let start = (i / media.len() as u64) * stride;
            EditRequest::Append {
                clip_id: ClipId(i + 1),
                media_id: m.id,
                source_in: at(start),
                source_out: at(start + SEGMENT),
            }
        })
        .collect();
    let view = |state: &AppState| get_state_inner(state).unwrap().timeline;
    let mut rev = apply_batch(state.clone(), Rev(0), appends).unwrap();
    assert_eq!(timeline_frames(&view(&state), frame, &media), 6 * SEGMENT);
    let second = view(&state).clips[1].sequence_start.0;
    rev = apply_edit(
        state.clone(),
        rev,
        EditRequest::Split {
            clip_id: ClipId(2),
            at: SeqTime(second + 225 * frame),
            right_clip_id: ClipId(7),
        },
    )
    .unwrap();
    rev = apply_edit(
        state.clone(),
        rev,
        EditRequest::Delete { clip_id: ClipId(7) },
    )
    .unwrap();
    rev = apply_edit(
        state.clone(),
        rev,
        EditRequest::Trim {
            clip_id: ClipId(4),
            edge: Edge::Out,
            delta: SeqTime(-30 * frame),
        },
    )
    .unwrap();
    rev = apply_edit(
        state.clone(),
        rev,
        EditRequest::Reorder {
            clip_id: ClipId(5),
            to_index: 0,
        },
    )
    .unwrap();
    rev = undo(state.clone(), rev).unwrap();
    assert_eq!(view(&state).clips[0].clip_id, ClipId(1));
    assert_eq!(redo(state.clone(), rev).unwrap(), Rev(7));
    assert_eq!(view(&state).clips[0].clip_id, ClipId(5));
    assert_eq!(
        timeline_frames(&view(&state), frame, &media),
        2700 - 225 - 30
    );

    // Save, close and reopen: timeline, media registry and source mapping survive exactly.
    let saved = root.join("project/real-flight.json");
    project_save_as(state.clone(), saved.to_string_lossy().into_owned()).unwrap();
    let before = get_state(state.clone()).unwrap();
    assert!(!before.dirty);
    project_close(state.clone()).unwrap();
    let reopened = project_open(state.clone(), saved.to_string_lossy().into_owned()).unwrap();
    assert_eq!(reopened.timeline, before.timeline);
    assert!(
        reopened.media == before.media,
        "media registry changed on reopen"
    );
    assert_eq!(reopened.revision.revision, Rev(0));
    assert!(!reopened.revision.can_undo);
    assert_eq!(reopened.thumbnails.len(), sources.len());

    // Keep editing after reopen; autosave persists it to the same project file.
    rev = apply_edit(
        state.clone(),
        Rev(0),
        EditRequest::Trim {
            clip_id: ClipId(1),
            edge: Edge::In,
            delta: SeqTime(30 * frame),
        },
    )
    .unwrap();
    rev = apply_edit(
        state.clone(),
        rev,
        EditRequest::Append {
            clip_id: ClipId(8),
            media_id: media[0].id,
            source_in: at(0),
            source_out: at(300),
        },
    )
    .unwrap();
    assert_eq!(rev, Rev(2));
    let trimmed = view(&state);
    let first = trimmed
        .clips
        .iter()
        .find(|c| c.clip_id == ClipId(1))
        .unwrap();
    assert_eq!(
        first.source_in,
        at(30),
        "trim-in must advance the exact source in"
    );
    let expected = timeline_frames(&trimmed, frame, &media);
    assert_eq!(expected, 2445 - 30 + 300);
    assert!(
        (1800..=3596).contains(&expected),
        "edit must last 1-2 minutes"
    );
    project_close(state.clone()).unwrap();
    let persisted = project_open(state.clone(), saved.to_string_lossy().into_owned()).unwrap();
    assert_eq!(persisted.timeline, trimmed, "continued edits must persist");
    rev = persisted.revision.revision;

    let preview_id = start_render(&state, Some(rev), None, cache.clone(), emit.clone()).unwrap();
    let preview = wait_for(&state, preview_id, LONG);
    assert_eq!(
        preview.state,
        JobState::Done,
        "{}",
        brief("preview", &preview)
    );
    let preview_done = preview.completion.unwrap();
    assert_eq!(preview_done.revision, Some(rev));
    let preview_path = PathBuf::from(preview_done.path.unwrap());
    assert!(canonical(&preview_path).starts_with(&cache_root));
    let preview_facts = probe(&preview_path);
    assert_eq!(
        (preview_facts.frame_rate, preview_facts.frame_count),
        (NTSC30, expected)
    );
    let mut exports = Vec::new();
    for (preset, width, height) in [
        (ExportPreset::Export1080p, 1920, 1080),
        (ExportPreset::Export4K30, 3840, 2160),
    ] {
        let destination = root.join(format!("exports/{height}p.mp4"));
        let job = start_render(
            &state,
            None,
            Some((preset, destination.clone(), false)),
            cache.clone(),
            emit.clone(),
        )
        .unwrap();
        let result = wait_for(&state, job, LONG);
        assert_eq!(result.state, JobState::Done, "{}", brief("export", &result));
        assert_eq!(
            (result.frames_done, result.total_frames),
            (Some(expected), Some(expected)),
            "{preset:?} progress"
        );
        let facts = probe(&destination);
        assert_eq!(
            (
                facts.width,
                facts.height,
                facts.frame_rate,
                facts.frame_count
            ),
            (width, height, NTSC30, expected),
            "{preset:?} output"
        );
        exports.push((preset, result.completion.unwrap().wall_time_ms));
    }
    project_close(state.clone()).unwrap();

    let fingerprints_after: Vec<_> = originals.iter().map(|p| fingerprint(p)).collect();
    assert!(
        fingerprints_before == fingerprints_after,
        "original media changed"
    );
    assert!(
        listing(&source_dirs) == listing_before,
        "files appeared beside the originals"
    );
    println!(
        "real-flight acceptance: {} clip(s) 3840x2160 @ 30000/1001 imported in {} ms; \
         timeline {expected} frames ({}/30000 s); save/close/reopen kept revision-reset \
         timeline, media and source mapping; preview {} frames @ 30000/1001 in {} ms; \
         exports {:?}; originals unchanged",
        media.len(),
        import_done.wall_time_ms,
        expected * 1001,
        preview_facts.frame_count,
        preview_done.wall_time_ms,
        exports,
    );
    drop(cleanup);
    assert!(!root.exists(), "test-owned output must be cleaned up");
}

/// Total frames of a gapless timeline whose clips map frame-exactly to 1x source ranges.
fn timeline_frames(view: &TimelineView, frame: i64, media: &[MediaDescriptor]) -> u64 {
    let mut end = 0;
    for c in &view.clips {
        assert_eq!(c.sequence_start.0, end, "timeline must stay gapless");
        let (i, o) = (c.source_in, c.source_out);
        // (out - in) seconds must equal the sequence duration in flicks.
        let span_num = o.num * i.den - i.num * o.den;
        let span_den = o.den * i.den;
        assert_eq!(
            span_num * i128::from(aero_core::time::FLICKS_PER_SECOND),
            i128::from(c.duration.0) * span_den,
            "clip duration must equal its source span"
        );
        assert_eq!(
            (i.num * 30_000) % (i.den * 1001),
            0,
            "source in is frame aligned"
        );
        assert!(media.iter().any(|m| m.id == c.media_id));
        end += c.duration.0;
    }
    assert_eq!(end % frame, 0, "timeline ends on a frame boundary");
    (end / frame) as u64
}

/// Length, mtime, read-only flag and a hash of sampled head/middle/tail bytes; never printed.
fn fingerprint(path: &std::path::Path) -> (u64, Option<std::time::SystemTime>, bool, u64) {
    use std::{
        hash::{DefaultHasher, Hash, Hasher},
        io::{Read, Seek, SeekFrom},
    };
    // IO failures here surface the source path in their Debug, so map each to a fixed message.
    let meta = sanitized(std::fs::metadata(path));
    let mut file = sanitized(std::fs::File::open(path));
    let mut hasher = DefaultHasher::new();
    let chunk = 4u64 << 20;
    for offset in [0, meta.len() / 2, meta.len().saturating_sub(chunk)] {
        let mut bytes = Vec::new();
        sanitized(file.seek(SeekFrom::Start(offset)));
        sanitized((&mut file).take(chunk).read_to_end(&mut bytes));
        bytes.hash(&mut hasher);
    }
    (
        meta.len(),
        meta.modified().ok(),
        meta.permissions().readonly(),
        hasher.finish(),
    )
}

/// Maps an IO failure whose Debug could carry source paths to a fixed panic message.
fn sanitized<T>(result: std::io::Result<T>) -> T {
    result.unwrap_or_else(|_| panic!("cannot fingerprint a configured original"))
}

/// RAII removal of the test-owned work directory, also on panic unwind; Drop is quiet so it
/// never masks the original test result.
struct CleanupGuard(std::path::PathBuf);
impl Drop for CleanupGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn cleanup_guard_removes_test_output_without_success() {
    let root = scoped_cache(std::env::temp_dir().join("aero-host-cleanup-guard"), 0);
    std::fs::create_dir_all(root.join("project")).unwrap();
    std::fs::write(root.join("project/out.txt"), b"x").unwrap();
    drop(CleanupGuard(root.clone()));
    assert!(!root.exists(), "guard must remove its directory on drop");
}
