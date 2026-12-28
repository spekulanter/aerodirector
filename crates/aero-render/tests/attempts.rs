//! Exercise the public jobs so a spec-building error cannot silently stop fallback.
use aero_api::{EditRequest, MediaDescriptor, ProjectSession, Resolution};
use aero_core::{
    history::Rev,
    ids::{ClipId, MediaId, ProjectId},
    source::ExactTime,
    time::{FrameRate, Rational32, SeqTime, SrcTime},
};
use aero_media::runner::{
    Captured, ProcessOutput, ProcessRunner, ProcessSpec, RunError, Termination,
};
use aero_render::{
    AudioMode, BackgroundMusicSpec, CancellationToken, DecodeMode, DescriptorResolver, Encoder,
    OutputResolution, PreviewCoordinator, RenderError, RenderGraph, RenderSettings, export,
    export_with_bgm, render_preview,
};
use std::{
    cell::RefCell,
    fs,
    path::PathBuf,
    rc::Rc,
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};

struct Fixture {
    dir: PathBuf,
    graph: RenderGraph,
    media: Vec<MediaDescriptor>,
}
impl Fixture {
    fn new(source_rate: Rational32, source_frames: i128) -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "aero-render-attempts-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let sources = dir.join("sources");
        fs::create_dir_all(&sources).unwrap();
        let mut session = ProjectSession::new(
            ProjectId(1),
            FrameRate::Fps29_97,
            Resolution {
                width: 64,
                height: 64,
            },
        );
        let mut media = Vec::new();
        for (index, (frame_rate, frames)) in [
            (Rational32::new(30_000, 1001), 30),
            (source_rate, source_frames),
        ]
        .into_iter()
        .enumerate()
        {
            let id = index as u64 + 1;
            let source = sources.join(format!("{id}.mp4"));
            fs::write(&source, b"synthetic fake input").unwrap();
            let descriptor = MediaDescriptor {
                id: MediaId(id),
                original_path: source.clone(),
                proxy_path: Some(source),
                frame_rate,
                time_base: Rational32::new(1, frame_rate.num),
                frame_count: 10_000,
                duration: SrcTime::new(10_000_000, Rational32::new(1, frame_rate.num)),
                resolution: Resolution {
                    width: 64,
                    height: 64,
                },
                has_audio: false,
                dji_summary: None,
                filmed_on: None,
                srt_path: None,
                role: Default::default(),
            };
            session.register_media(descriptor.clone()).unwrap();
            session
                .apply(
                    Rev(index as u64),
                    EditRequest::Append {
                        clip_id: ClipId(id),
                        media_id: MediaId(id),
                        source_in: ExactTime::ZERO,
                        source_out: ExactTime::new(
                            frames * i128::from(frame_rate.den),
                            i128::from(frame_rate.num),
                        )
                        .unwrap(),
                    },
                )
                .unwrap();
            media.push(descriptor);
        }
        let graph = RenderGraph::from_session(
            &session,
            FrameRate::Fps29_97,
            OutputResolution {
                width: 64,
                height: 64,
            },
        )
        .unwrap();
        Self { dir, graph, media }
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

#[derive(Default)]
struct FakeRunner {
    succeed: Option<(Encoder, DecodeMode)>,
    cancel_after_render: Option<CancellationToken>,
    attempts: RefCell<Vec<(Encoder, DecodeMode)>>,
    outputs: RefCell<Vec<PathBuf>>,
}
impl ProcessRunner for FakeRunner {
    fn run(&self, spec: &ProcessSpec) -> Result<ProcessOutput, RunError> {
        let encoder_arg = spec.args.windows(2).find(|p| p[0] == "-c:v").unwrap();
        let encoder = Encoder::FALLBACK
            .into_iter()
            .find(|e| encoder_arg[1] == e.name())
            .unwrap();
        let decode = match spec.args.windows(2).find(|p| p[0] == "-hwaccel") {
            Some(p) if p[1] == "d3d11va" => DecodeMode::D3d11va,
            Some(_) => panic!("incompatible CUDA must never launch"),
            None => DecodeMode::Software,
        };
        self.attempts.borrow_mut().push((encoder, decode));
        let script_arg = spec
            .args
            .windows(2)
            .find(|p| p[0] == "-/filter_complex")
            .unwrap();
        let script = fs::read_to_string(PathBuf::from(&script_arg[1])).unwrap();
        assert_eq!(script.matches("fps=30000/1001").count(), 2);
        assert!(script.contains("[0:v:0]"));
        assert!(script.contains("[1:v:0]"));
        assert!(
            spec.args
                .windows(2)
                .any(|p| p[0] == "-map" && p[1] == "[outv]")
        );
        let output = PathBuf::from(spec.args.last().unwrap());
        self.outputs.borrow_mut().push(output.clone());
        let success = self.succeed == Some((encoder, decode));
        // Failed processes can leave a partial output too.
        fs::write(
            output,
            if success {
                b"good render"
            } else {
                b"bad partial"
            },
        )
        .unwrap();
        if let Some(token) = &self.cancel_after_render {
            token.cancel();
        }
        Ok(ProcessOutput {
            termination: Termination::Exited(if success { 0 } else { 1 }),
            stdout: Captured::default(),
            stderr: Captured::default(),
            elapsed: Duration::ZERO,
        })
    }
}

fn exercise_fallback(source_rate: Rational32, source_frames: i128) {
    let fixture = Fixture::new(source_rate, source_frames);
    let attempts = [
        (Encoder::Nvenc, DecodeMode::D3d11va),
        (Encoder::Nvenc, DecodeMode::Software),
        (Encoder::MediaFoundation, DecodeMode::D3d11va),
        (Encoder::MediaFoundation, DecodeMode::Software),
        (Encoder::Qsv, DecodeMode::D3d11va),
        (Encoder::Qsv, DecodeMode::Software),
        (Encoder::Libx264, DecodeMode::D3d11va),
        (Encoder::Libx264, DecodeMode::Software),
    ];
    for (index, &success) in attempts.iter().enumerate() {
        for preview in [false, true] {
            let runner = FakeRunner {
                succeed: Some(success),
                ..Default::default()
            };
            let cancel = CancellationToken::default();
            let path = if preview {
                let job = render_preview(
                    &runner,
                    &fixture.graph,
                    &fixture.media,
                    &DescriptorResolver,
                    "ffmpeg",
                    &fixture.dir.join("cache"),
                    index as u64,
                    &cancel,
                    |_| {},
                )
                .unwrap();
                assert_eq!((job.encoder, job.decode_mode), success);
                job.path
            } else {
                let path = fixture.dir.join("exports").join(format!("{index}.mp4"));
                let result = export(
                    &runner,
                    &fixture.graph,
                    &fixture.media,
                    &DescriptorResolver,
                    RenderSettings::Export1080p,
                    "ffmpeg",
                    &path,
                    false,
                    &cancel,
                    AudioMode::Silent,
                    |_| {},
                )
                .unwrap();
                assert_eq!((result.0, result.1), success);
                path
            };
            assert_eq!(*runner.attempts.borrow(), attempts[..=index]);
            assert_eq!(fs::read(path).unwrap(), b"good render");
            assert!(runner.outputs.borrow().iter().all(|p| !p.exists()));
        }
    }
}

#[test]
fn export_and_preview_mixed_5994_2997_skip_cuda_and_exhaust_fallback_order() {
    exercise_fallback(Rational32::new(60_000, 1001), 60);
}
#[test]
fn export_and_preview_mixed_integer30_2997_skip_cuda_and_exhaust_fallback_order() {
    // 1001 source frames at 30 fps span exactly 1000 sequence frames at 29.97.
    exercise_fallback(Rational32::new(30, 1), 1001);
}

#[test]
fn missing_background_music_is_skipped_with_warning() {
    struct SuccessfulExportRunner;
    impl ProcessRunner for SuccessfulExportRunner {
        fn run(&self, spec: &ProcessSpec) -> Result<ProcessOutput, RunError> {
            let script_arg = spec
                .args
                .windows(2)
                .find(|pair| pair[0] == "-/filter_complex")
                .expect("filter script argument");
            let script = fs::read_to_string(PathBuf::from(&script_arg[1])).unwrap();
            let has_bgm = script.contains("amix=inputs=2");
            if !has_bgm {
                fs::write(
                    PathBuf::from(spec.args.last().unwrap()),
                    b"video-only-soundtrack fallback",
                )
                .unwrap();
            }
            Ok(ProcessOutput {
                termination: Termination::Exited(if has_bgm { 1 } else { 0 }),
                stdout: Captured::default(),
                stderr: Captured::default(),
                elapsed: Duration::ZERO,
            })
        }
    }

    let fixture = Fixture::new(Rational32::new(60_000, 1001), 60);
    let output = fixture.dir.join("exports/without-invalid-bgm.mp4");
    let (_, _, _, warning) = export_with_bgm(
        &SuccessfulExportRunner,
        &fixture.graph,
        &fixture.media,
        &DescriptorResolver,
        RenderSettings::Export1080p,
        "ffmpeg",
        &output,
        false,
        &CancellationToken::default(),
        AudioMode::SourceAudio,
        Some(&BackgroundMusicSpec {
            file_path: fixture.dir.join("missing-audio.wav"),
            volume_db: -6.0,
            start: SeqTime::ZERO,
            beats_ms: Vec::new(),
            ..BackgroundMusicSpec::default()
        }),
        |_| {},
    )
    .unwrap();
    assert_eq!(
        warning.as_deref(),
        Some("Background music is missing, unreadable, or has no audio; exported without it.")
    );
    assert_eq!(fs::read(output).unwrap(), b"video-only-soundtrack fallback");
}

#[test]
fn unrelated_render_error_does_not_retry_without_music_or_warn_about_music() {
    if std::process::Command::new("ffprobe")
        .arg("-version")
        .output()
        .is_err()
    {
        return;
    }
    struct RejectRender(Rc<std::cell::Cell<usize>>);
    impl ProcessRunner for RejectRender {
        fn run(&self, _spec: &ProcessSpec) -> Result<ProcessOutput, RunError> {
            self.0.set(self.0.get() + 1);
            Ok(ProcessOutput {
                termination: Termination::Exited(1),
                stdout: Captured::default(),
                stderr: Captured {
                    bytes: b"encoder failed: disk full".to_vec(),
                    truncated: false,
                },
                elapsed: Duration::ZERO,
            })
        }
    }

    // Uniform 29.97 sources: CUDA decode is not skipped, so the full 9-attempt
    // chain (3 NVENC + 2 + 2 + 2) runs. Mixed rates skip CUDA (8 attempts).
    let fixture = Fixture::new(Rational32::new(30_000, 1001), 30);
    let soundtrack = fixture.dir.join("valid-soundtrack.wav");
    // Minimal mono PCM WAV, enough for ffprobe to establish an audio stream.
    let data_len = 48_000u32 * 2;
    let mut wav = Vec::from(*b"RIFF");
    wav.extend((36 + data_len).to_le_bytes());
    wav.extend(*b"WAVEfmt ");
    wav.extend(16u32.to_le_bytes());
    wav.extend(1u16.to_le_bytes());
    wav.extend(1u16.to_le_bytes());
    wav.extend(48_000u32.to_le_bytes());
    wav.extend(96_000u32.to_le_bytes());
    wav.extend(2u16.to_le_bytes());
    wav.extend(16u16.to_le_bytes());
    wav.extend(*b"data");
    wav.extend(data_len.to_le_bytes());
    wav.resize(44 + data_len as usize, 0);
    fs::write(&soundtrack, wav).unwrap();

    let attempts = Rc::new(std::cell::Cell::new(0));
    let result = export_with_bgm(
        &RejectRender(attempts.clone()),
        &fixture.graph,
        &fixture.media,
        &DescriptorResolver,
        RenderSettings::Export1080p,
        "ffmpeg",
        &fixture.dir.join("exports/failed.mp4"),
        false,
        &CancellationToken::default(),
        AudioMode::SourceAudio,
        Some(&BackgroundMusicSpec {
            file_path: soundtrack,
            volume_db: -6.0,
            start: SeqTime::ZERO,
            beats_ms: Vec::new(),
            ..BackgroundMusicSpec::default()
        }),
        |_| {},
    );
    assert!(matches!(result, Err(RenderError::Process(message)) if message.contains("disk full")));
    assert_eq!(
        attempts.get(),
        9,
        "only the normal encoder/decode fallback chain should run"
    );
}

#[test]
fn failed_or_cancelled_preview_keeps_last_good_and_success_replaces_it() {
    let fixture = Fixture::new(Rational32::new(60_000, 1001), 60);
    let cache = fixture.dir.join("cache");
    let path = cache.join("preview/7.mp4");
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, b"last good").unwrap();
    let fail = FakeRunner::default();
    assert!(matches!(
        render_preview(
            &fail,
            &fixture.graph,
            &fixture.media,
            &DescriptorResolver,
            "ffmpeg",
            &cache,
            7,
            &CancellationToken::default(),
            |_| {}
        ),
        Err(RenderError::Process(_))
    ));
    assert_eq!(fail.attempts.borrow().len(), 8);
    assert_eq!(fs::read(&path).unwrap(), b"last good");
    assert!(fail.outputs.borrow().iter().all(|p| !p.exists()));
    let coordinator = PreviewCoordinator::default();
    let old = coordinator.begin(7);
    let new = coordinator.begin(7);
    assert!(old.is_cancelled());
    assert!(!new.is_cancelled());
    assert!(matches!(
        render_preview(
            &fail,
            &fixture.graph,
            &fixture.media,
            &DescriptorResolver,
            "ffmpeg",
            &cache,
            7,
            &old,
            |_| {}
        ),
        Err(RenderError::Cancelled)
    ));
    assert_eq!(fs::read(&path).unwrap(), b"last good");
    let in_flight = CancellationToken::default();
    let cancelled = FakeRunner {
        succeed: Some((Encoder::Nvenc, DecodeMode::D3d11va)),
        cancel_after_render: Some(in_flight.clone()),
        ..Default::default()
    };
    assert!(matches!(
        render_preview(
            &cancelled,
            &fixture.graph,
            &fixture.media,
            &DescriptorResolver,
            "ffmpeg",
            &cache,
            7,
            &in_flight,
            |_| {}
        ),
        Err(RenderError::Cancelled)
    ));
    assert_eq!(fs::read(&path).unwrap(), b"last good");
    assert!(cancelled.outputs.borrow().iter().all(|p| !p.exists()));
    let success = FakeRunner {
        succeed: Some((Encoder::Nvenc, DecodeMode::D3d11va)),
        ..Default::default()
    };
    render_preview(
        &success,
        &fixture.graph,
        &fixture.media,
        &DescriptorResolver,
        "ffmpeg",
        &cache,
        7,
        &new,
        |_| {},
    )
    .unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"good render");
    assert_ne!(fail.outputs.borrow()[0], success.outputs.borrow()[0]);
}

#[test]
fn missing_proxy_remains_fatal_instead_of_being_skipped() {
    let mut fixture = Fixture::new(Rational32::new(60_000, 1001), 60);
    fixture.media[1].proxy_path = None;
    let runner = FakeRunner::default();
    assert!(matches!(
        render_preview(
            &runner,
            &fixture.graph,
            &fixture.media,
            &DescriptorResolver,
            "ffmpeg",
            &fixture.dir.join("cache"),
            1,
            &CancellationToken::default(),
            |_| {}
        ),
        Err(RenderError::MissingPath)
    ));
    assert!(runner.attempts.borrow().is_empty());
}
