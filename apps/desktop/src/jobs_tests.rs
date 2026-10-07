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
            Some((preset, destination.clone(), false)),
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
            Some((preset, destination.clone(), false)),
            cache.clone(),
            emit.clone(),
        )
        .unwrap();
        assert_eq!(wait(&state, refused).error.unwrap().code, "output_exists");
        assert_eq!(std::fs::read(&destination).unwrap(), before);
        let overwrite = start_render(
            &state,
            None,
            Some((preset, destination, true)),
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
