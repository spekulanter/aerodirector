use aero_api::{MediaDescriptor, Resolution};
use aero_core::{
    ids::{ClipId, MediaId},
    source::ExactTime,
    style::{SpeedCurve, SpeedRamp},
    time::{FrameRate, Rational32, SeqTime, SrcTime},
};
use aero_media::runner::ProcessSpec;
use aero_render::{
    AudioMode, BackgroundMusicSpec, Encoder, MediaResolver, OutputResolution, RenderGraph,
    RenderSegment, RenderSettings, build_spec, build_spec_with_bgm,
};
use std::{
    path::{Path, PathBuf},
    process::Command,
};

struct Resolver;
impl MediaResolver for Resolver {
    fn resolve(&self, m: &MediaDescriptor, _: aero_render::MediaQuality) -> Option<PathBuf> {
        Some(m.original_path.clone())
    }
}
fn ffmpeg() -> Option<PathBuf> {
    std::env::var_os("AERO_FFMPEG")
        .map(PathBuf::from)
        .or_else(|| Some("ffmpeg".into()))
}
fn run(program: &Path, args: &[String]) {
    let out = ffmpeg_command(program, args.iter().map(std::ffi::OsString::from))
        .output()
        .expect("launch ffmpeg");
    assert!(
        out.status.success(),
        "ffmpeg failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}
fn ffmpeg_command(program: &Path, args: impl IntoIterator<Item = std::ffi::OsString>) -> Command {
    let mut command = Command::new(program);
    for arg in args {
        let text = arg.to_string_lossy();
        if program
            .extension()
            .is_some_and(|extension| extension == "exe")
            && (text.starts_with("/mnt/") || text.starts_with("/tmp/"))
        {
            let windows_path = Command::new("wslpath")
                .args(["-w", text.as_ref()])
                .output()
                .expect("convert WSL path for Windows FFmpeg");
            assert!(windows_path.status.success(), "wslpath failed");
            command.arg(String::from_utf8_lossy(&windows_path.stdout).trim());
        } else {
            command.arg(arg);
        }
    }
    command
}
fn descriptor(path: &Path, rate: Rational32, tb: Rational32) -> MediaDescriptor {
    MediaDescriptor {
        id: MediaId(1),
        original_path: path.into(),
        proxy_path: None,
        frame_rate: rate,
        time_base: tb,
        frame_count: 600,
        duration: SrcTime::new(60_000_000, tb),
        resolution: Resolution {
            width: 64,
            height: 64,
        },
        has_audio: false,
        dji_summary: None,
        filmed_on: None,
        srt_path: None,
        role: Default::default(),
    }
}
fn frame_md5(program: &Path, input: &Path) -> Vec<String> {
    let out = ffmpeg_command(
        program,
        ["-v", "error", "-i"]
            .into_iter()
            .map(std::ffi::OsString::from)
            .chain(std::iter::once(input.as_os_str().to_owned()))
            .chain(
                ["-map", "0:v:0", "-f", "framemd5", "-"]
                    .into_iter()
                    .map(std::ffi::OsString::from),
            ),
    )
    .output()
    .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter(|line| !line.starts_with('#') && !line.trim().is_empty())
        .map(|line| line.rsplit(',').next().unwrap().trim().to_owned())
        .collect()
}
fn tmp() -> PathBuf {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let base = std::env::var_os("AERO_TEST_TMPDIR")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let p = base.join(format!(
        "aero-render-integration-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    ));
    std::fs::create_dir_all(&p).unwrap();
    p
}

fn force_software_decode(spec: &mut ProcessSpec) {
    let mut i = 0;
    while i < spec.args.len() {
        if spec.args[i] == "-hwaccel" {
            spec.args.drain(i..=i + 1);
        } else {
            i += 1;
        }
    }
}

#[test]
fn ffmpeg_dissolve_preserves_model_frame_count() {
    let ff = ffmpeg().expect("ffmpeg path");
    if Command::new(&ff).arg("-version").output().is_err() {
        return;
    }
    let dir = tmp();
    let source = dir.join("dissolve-source.mkv");
    run(
        &ff,
        &[
            "-v".into(),
            "error".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "testsrc2=size=64x64:rate=30".into(),
            "-frames:v".into(),
            "60".into(),
            "-c:v".into(),
            "ffv1".into(),
            source.to_string_lossy().into_owned(),
        ],
    );
    let rate = Rational32::new(30, 1);
    let segment = |first: i64, count: i64, transition| RenderSegment {
        clip_id: ClipId(1),
        media_id: MediaId(1),
        source_in: ExactTime::new(i128::from(first), 30).unwrap(),
        source_out: ExactTime::new(i128::from(first + count), 30).unwrap(),
        seq_start: SeqTime(first * FrameRate::Fps30.frame_flicks()),
        duration: SeqTime(count * FrameRate::Fps30.frame_flicks()),
        source_first_frame: first,
        source_end_frame: first + count,
        source_spare: ExactTime::ZERO,
        sequence_first_frame: first,
        frame_count: count as u64,
        speed_pct: 100,
        muted: false,
        audio_gain_db: 0.0,
        audio_fade_in: SeqTime::ZERO,
        audio_fade_out: SeqTime::ZERO,
        transition_in_frames: transition,
        transition_kind: aero_core::model::TransitionKind::Fade,
        look: Default::default(),
        ramp: Default::default(),
        motion: Default::default(),
        effect: Default::default(),
        effect_range: None,
        adjust: Default::default(),
        focus: 500,
    };
    let graph = RenderGraph {
        frame_rate: rate,
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![segment(0, 30, 0), segment(30, 30, 24)],
        // The dissolve runs over the first frames of its clip, so the film is
        // as long as its clips together.
        total_frames: 60,
        look: Default::default(),
        adjust: Default::default(),
        finish: Default::default(),
        titles: Vec::new(),
        sounds: Vec::new(),
        graphics: Vec::new(),
    };
    let media = vec![descriptor(&source, rate, Rational32::new(1, 30))];
    let script = dir.join("dissolve.filter");
    let output = dir.join("dissolve-output.mkv");
    let mut spec = build_spec(
        &graph,
        &media,
        &Resolver,
        RenderSettings::Export1080p,
        ff.clone(),
        &script,
        &output,
        Encoder::Libx264,
        AudioMode::Silent,
    )
    .unwrap();
    force_software_decode(&mut spec);
    for arg in &mut spec.args {
        if arg == "libx264" {
            *arg = "ffv1".into();
        }
        if arg == "mp4" {
            *arg = "matroska".into();
        }
    }
    let child = ffmpeg_command(&spec.program, spec.args.clone())
        .current_dir(spec.cwd.as_ref().unwrap())
        .output()
        .unwrap();
    assert!(
        child.status.success(),
        "{}",
        String::from_utf8_lossy(&child.stderr)
    );
    assert_eq!(frame_md5(&ff, &output).len(), graph.total_frames as usize);
    let filter = std::fs::read_to_string(script).unwrap();
    assert!(filter.contains("xfade=transition=fade"));
    // xfade offset is in SECONDS, not frames: the cut at 30 frames / 30 fps.
    assert!(filter.contains("offset=1"));
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn ffmpeg_dissolve_after_a_plain_cut_keeps_matching_timebases() {
    let ff = ffmpeg().expect("ffmpeg path");
    if Command::new(&ff).arg("-version").output().is_err() {
        return;
    }
    let dir = tmp();
    let source = dir.join("mixed-source.mkv");
    run(
        &ff,
        &[
            "-v".into(),
            "error".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "testsrc2=size=64x64:rate=30".into(),
            "-frames:v".into(),
            "90".into(),
            "-c:v".into(),
            "ffv1".into(),
            source.to_string_lossy().into_owned(),
        ],
    );
    let rate = Rational32::new(30, 1);
    let segment = |first: i64, count: i64, transition| RenderSegment {
        clip_id: ClipId(1),
        media_id: MediaId(1),
        source_in: ExactTime::new(i128::from(first), 30).unwrap(),
        source_out: ExactTime::new(i128::from(first + count), 30).unwrap(),
        seq_start: SeqTime(first * FrameRate::Fps30.frame_flicks()),
        duration: SeqTime(count * FrameRate::Fps30.frame_flicks()),
        source_first_frame: first,
        source_end_frame: first + count,
        source_spare: ExactTime::ZERO,
        sequence_first_frame: first,
        frame_count: count as u64,
        speed_pct: 100,
        muted: false,
        audio_gain_db: 0.0,
        audio_fade_in: SeqTime::ZERO,
        audio_fade_out: SeqTime::ZERO,
        transition_in_frames: transition,
        transition_kind: aero_core::model::TransitionKind::Fade,
        look: Default::default(),
        ramp: Default::default(),
        motion: Default::default(),
        effect: Default::default(),
        effect_range: None,
        adjust: Default::default(),
        focus: 500,
    };
    let graph = RenderGraph {
        frame_rate: rate,
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![segment(0, 30, 0), segment(30, 30, 0), segment(60, 30, 12)],
        // The dissolve runs over the first frames of its clip, so the film is
        // as long as its clips together.
        total_frames: 90,
        look: Default::default(),
        adjust: Default::default(),
        finish: Default::default(),
        titles: Vec::new(),
        sounds: Vec::new(),
        graphics: Vec::new(),
    };
    let media = vec![descriptor(&source, rate, Rational32::new(1, 30))];
    let script = dir.join("mixed.filter");
    let output = dir.join("mixed-output.mkv");
    let mut spec = build_spec(
        &graph,
        &media,
        &Resolver,
        RenderSettings::Export1080p,
        ff.clone(),
        &script,
        &output,
        Encoder::Libx264,
        AudioMode::Silent,
    )
    .unwrap();
    force_software_decode(&mut spec);
    for arg in &mut spec.args {
        if arg == "libx264" {
            *arg = "ffv1".into();
        }
        if arg == "mp4" {
            *arg = "matroska".into();
        }
    }
    let child = ffmpeg_command(&spec.program, spec.args.clone())
        .current_dir(spec.cwd.as_ref().unwrap())
        .output()
        .unwrap();
    assert!(
        child.status.success(),
        "{}",
        String::from_utf8_lossy(&child.stderr)
    );
    assert_eq!(frame_md5(&ff, &output).len(), graph.total_frames as usize);
    let filter = std::fs::read_to_string(script).unwrap();
    assert!(filter.contains("xfade=transition=fade"));
    assert!(filter.contains("concat=n=2:v=1:a=0,fps=30/1"));
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn ffmpeg_background_music_filter_graph_exports_video_and_mixed_audio() {
    let Some(ff) = ffmpeg() else { return };
    if Command::new(&ff).arg("-version").output().is_err() {
        return;
    }
    let dir = tmp();
    let input_dir = dir.join("inputs");
    std::fs::create_dir_all(&input_dir).unwrap();
    let source = input_dir.join("source-with-audio.mkv");
    let soundtrack = dir.join("soundtrack.wav");
    run(
        &ff,
        &[
            "-v".into(),
            "error".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "testsrc2=size=64x64:rate=30".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "sine=frequency=440:sample_rate=48000".into(),
            "-t".into(),
            "1".into(),
            "-c:v".into(),
            "ffv1".into(),
            "-c:a".into(),
            "pcm_s16le".into(),
            source.to_string_lossy().into_owned(),
        ],
    );
    run(
        &ff,
        &[
            "-v".into(),
            "error".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "sine=frequency=880:sample_rate=48000:duration=0.25".into(),
            "-c:a".into(),
            "pcm_s16le".into(),
            soundtrack.to_string_lossy().into_owned(),
        ],
    );
    let rate = Rational32::new(30, 1);
    let graph = RenderGraph {
        frame_rate: rate,
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: (0..3)
            .map(|i| RenderSegment {
                clip_id: ClipId(1),
                media_id: MediaId(1),
                source_in: ExactTime::new(0, 30).unwrap(),
                source_out: ExactTime::new(30, 30).unwrap(),
                seq_start: SeqTime(i * 24 * FrameRate::Fps30.frame_flicks()),
                duration: SeqTime(30 * FrameRate::Fps30.frame_flicks()),
                source_first_frame: 0,
                source_end_frame: 30,
                source_spare: ExactTime::ZERO,
                sequence_first_frame: i * 24,
                frame_count: 30,
                speed_pct: 100,
                muted: false,
                audio_gain_db: 0.0,
                audio_fade_in: SeqTime::ZERO,
                audio_fade_out: SeqTime::ZERO,
                transition_in_frames: if i == 0 { 0 } else { 6 },
                transition_kind: aero_core::model::TransitionKind::Fade,
                look: Default::default(),
                ramp: Default::default(),
                motion: Default::default(),
                effect: Default::default(),
                effect_range: None,
                adjust: Default::default(),
                focus: 500,
            })
            .collect(),
        total_frames: 90,
        look: Default::default(),
        adjust: Default::default(),
        finish: Default::default(),
        titles: Vec::new(),
        sounds: Vec::new(),
        graphics: Vec::new(),
    };
    let mut media_descriptor = descriptor(&source, rate, Rational32::new(1, 30));
    // Deliberately silent source audio verifies that the BGM still makes it
    // through the generated silence and transition audio-concat path.
    media_descriptor.has_audio = false;
    let media = vec![media_descriptor];
    let mut spec = build_spec_with_bgm(
        &graph,
        &media,
        &Resolver,
        RenderSettings::Export1080p,
        ff.clone(),
        &dir.join("mix.filter"),
        &dir.join("mix.mp4"),
        Encoder::Libx264,
        AudioMode::SourceAudio,
        Some(&BackgroundMusicSpec {
            file_path: soundtrack.clone(),
            volume_db: -6.0,
            start: SeqTime::ZERO,
            beats_ms: Vec::new(),
            ..BackgroundMusicSpec::default()
        }),
    )
    .unwrap();
    let inputs: Vec<_> = spec
        .args
        .windows(2)
        .filter(|pair| pair[0] == "-i")
        .map(|pair| pair[1].clone())
        .collect();
    assert_eq!(
        inputs.len(),
        4,
        "three repeated clips plus soundtrack: {inputs:?}"
    );
    assert_eq!(inputs[0], inputs[1]);
    assert_eq!(inputs[1], inputs[2]);
    assert_eq!(inputs[3], soundtrack.as_os_str());
    force_software_decode(&mut spec);
    for arg in &mut spec.args {
        if arg == "libx264" {
            *arg = "ffv1".into();
        }
        if arg == "mp4" {
            *arg = "matroska".into();
        }
    }
    let child = ffmpeg_command(&spec.program, spec.args.clone())
        .current_dir(spec.cwd.as_ref().unwrap())
        .output()
        .unwrap();
    assert!(
        child.status.success(),
        "{}",
        String::from_utf8_lossy(&child.stderr)
    );
    assert_eq!(frame_md5(&ff, &dir.join("mix.mp4")).len(), 90);
    let graph_script = std::fs::read_to_string(dir.join("mix.filter")).unwrap();
    assert!(graph_script.contains("[3:a:0]"));
    assert_eq!(graph_script.matches("xfade=transition=fade").count(), 2);
    assert!(graph_script.contains("concat=n=3:v=0:a=1[outa]"));
    let probe = ffmpeg_command(
        &ff,
        ["-v", "error", "-i"]
            .into_iter()
            .map(std::ffi::OsString::from)
            .chain(std::iter::once(dir.join("mix.mp4").into_os_string()))
            .chain(
                ["-map", "0:a:0", "-f", "null", "-"]
                    .into_iter()
                    .map(std::ffi::OsString::from),
            ),
    )
    .output()
    .unwrap();
    assert!(
        probe.status.success(),
        "{}",
        String::from_utf8_lossy(&probe.stderr)
    );
    let levels = ffmpeg_command(
        &ff,
        ["-hide_banner", "-i"]
            .into_iter()
            .map(std::ffi::OsString::from)
            .chain(std::iter::once(dir.join("mix.mp4").into_os_string()))
            .chain(
                ["-af", "volumedetect", "-f", "null", "-"]
                    .into_iter()
                    .map(std::ffi::OsString::from),
            ),
    )
    .output()
    .unwrap();
    let levels = String::from_utf8_lossy(&levels.stderr);
    assert!(
        levels.contains("mean_volume:") && !levels.contains("mean_volume: -inf"),
        "BGM should be audible on silent clips: {levels}"
    );

    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn ffmpeg_cut_reorder_is_frame_exact() {
    let Some(ff) = ffmpeg() else { return };
    if Command::new(&ff).arg("-version").output().is_err() {
        return;
    }
    let dir = tmp();
    let source = dir.join("src.mkv");
    run(
        &ff,
        &[
            "-v".into(),
            "error".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "testsrc2=size=64x64:rate=30000/1001".into(),
            "-frames:v".into(),
            "60".into(),
            "-c:v".into(),
            "ffv1".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            source.to_string_lossy().into_owned(),
        ],
    );
    let rate = FrameRate::Fps29_97;
    let ffps = rate.frame_flicks();
    let mut segs = Vec::new();
    for (index, (first, seq)) in [(10, 0), (40, 10), (0, 20)].into_iter().enumerate() {
        segs.push(RenderSegment {
            clip_id: ClipId(1),
            media_id: MediaId(1),
            source_in: ExactTime::new(i128::from(first) * 1001, 30_000).unwrap(),
            source_out: ExactTime::new(i128::from(first + 10) * 1001, 30_000).unwrap(),
            seq_start: SeqTime(seq * ffps),
            duration: SeqTime(10 * ffps),
            source_first_frame: first,
            source_end_frame: first + 10,
            source_spare: ExactTime::ZERO,
            sequence_first_frame: seq,
            frame_count: 10,
            speed_pct: 100,
            muted: false,
            audio_gain_db: 0.0,
            audio_fade_in: SeqTime::ZERO,
            audio_fade_out: SeqTime::ZERO,
            transition_in_frames: 0,
            transition_kind: aero_core::model::TransitionKind::Fade,
            look: Default::default(),
            ramp: Default::default(),
            motion: Default::default(),
            effect: Default::default(),
            effect_range: None,
            adjust: Default::default(),
            focus: 500,
        });
        let _ = index;
    }
    let graph = RenderGraph {
        frame_rate: Rational32::new(30_000, 1001),
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: segs,
        total_frames: 30,
        look: Default::default(),
        adjust: Default::default(),
        finish: Default::default(),
        titles: Vec::new(),
        sounds: Vec::new(),
        graphics: Vec::new(),
    };
    let media = vec![descriptor(
        &source,
        Rational32::new(30_000, 1001),
        Rational32::new(1, 30_000),
    )];
    let script = dir.join("cut.filter");
    let output = dir.join("cut.mkv");
    let mut spec = build_spec(
        &graph,
        &media,
        &Resolver,
        RenderSettings::Export1080p,
        ff.clone(),
        &script,
        &output,
        Encoder::Libx264,
        AudioMode::Silent,
    )
    .unwrap();
    force_software_decode(&mut spec);
    for i in 0..spec.args.len() {
        if spec.args[i] == "libx264" {
            spec.args[i] = "ffv1".into()
        }
        if spec.args[i] == "mp4" {
            spec.args[i] = "matroska".into()
        }
    }
    let mut cmd = Command::new(&spec.program);
    cmd.args(&spec.args);
    let result = cmd.output().unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    let oracle_script = dir.join("oracle.filter");
    std::fs::write(&oracle_script,"[0:v]trim=start_frame=10:end_frame=20,setpts=PTS-STARTPTS,scale=64:64,fps=30000/1001,format=yuv420p[a];[1:v]trim=start_frame=40:end_frame=50,setpts=PTS-STARTPTS,scale=64:64,fps=30000/1001,format=yuv420p[b];[2:v]trim=start_frame=0:end_frame=10,setpts=PTS-STARTPTS,scale=64:64,fps=30000/1001,format=yuv420p[c];[a][b][c]concat=n=3:v=1:a=0[out]\n").unwrap();
    let oracle = dir.join("oracle.mkv");
    run(
        &ff,
        &[
            "-v".into(),
            "error".into(),
            "-i".into(),
            source.to_string_lossy().into_owned(),
            "-i".into(),
            source.to_string_lossy().into_owned(),
            "-i".into(),
            source.to_string_lossy().into_owned(),
            "-/filter_complex".into(),
            oracle_script.to_string_lossy().into_owned(),
            "-map".into(),
            "[out]".into(),
            "-c:v".into(),
            "ffv1".into(),
            "-color_primaries".into(),
            "bt709".into(),
            "-color_trc".into(),
            "bt709".into(),
            "-colorspace".into(),
            "bt709".into(),
            oracle.to_string_lossy().into_owned(),
        ],
    );
    let actual = frame_md5(&ff, &output);
    let expected = frame_md5(&ff, &oracle);
    assert_eq!(actual.len(), 30);
    assert_eq!(actual, expected);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn ffmpeg_5994_source_conforms_to_2997_sequence_duration() {
    let Some(ff) = ffmpeg() else { return };
    if Command::new(&ff).arg("-version").output().is_err() {
        return;
    }
    let dir = tmp();
    let source = dir.join("source-5994.mkv");
    run(
        &ff,
        &[
            "-v".into(),
            "error".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "testsrc2=size=64x64:rate=60000/1001".into(),
            "-frames:v".into(),
            "60".into(),
            "-c:v".into(),
            "ffv1".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            source.to_string_lossy().into_owned(),
        ],
    );
    let frames = 30i64;
    let segment = RenderSegment {
        clip_id: ClipId(1),
        media_id: MediaId(1),
        source_in: ExactTime::ZERO,
        source_out: ExactTime::new(1001, 1000).unwrap(),
        seq_start: SeqTime::ZERO,
        duration: SeqTime(frames * FrameRate::Fps29_97.frame_flicks()),
        source_first_frame: 0,
        source_end_frame: 60,
        source_spare: ExactTime::ZERO,
        sequence_first_frame: 0,
        frame_count: 30,
        speed_pct: 100,
        muted: false,
        audio_gain_db: 0.0,
        audio_fade_in: SeqTime::ZERO,
        audio_fade_out: SeqTime::ZERO,
        transition_in_frames: 0,
        transition_kind: aero_core::model::TransitionKind::Fade,
        look: Default::default(),
        ramp: Default::default(),
        motion: Default::default(),
        effect: Default::default(),
        effect_range: None,
        adjust: Default::default(),
        focus: 500,
    };
    let graph = RenderGraph {
        frame_rate: Rational32::new(30_000, 1001),
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![segment],
        total_frames: 30,
        look: Default::default(),
        adjust: Default::default(),
        finish: Default::default(),
        titles: Vec::new(),
        sounds: Vec::new(),
        graphics: Vec::new(),
    };
    let media = vec![descriptor(
        &source,
        Rational32::new(60_000, 1001),
        Rational32::new(1, 60_000),
    )];
    let output = dir.join("conformed.mkv");
    let script = dir.join("conform.filter");
    let mut spec = build_spec(
        &graph,
        &media,
        &Resolver,
        RenderSettings::Export1080p,
        ff.clone(),
        &script,
        &output,
        Encoder::Libx264,
        AudioMode::Silent,
    )
    .unwrap();
    force_software_decode(&mut spec);
    for i in 0..spec.args.len() {
        if spec.args[i] == "libx264" {
            spec.args[i] = "ffv1".into()
        }
        if spec.args[i] == "mp4" {
            spec.args[i] = "matroska".into()
        }
    }
    let child = ffmpeg_command(&spec.program, spec.args.clone())
        .current_dir(spec.cwd.as_ref().unwrap())
        .output()
        .unwrap();
    assert!(
        child.status.success(),
        "{}",
        String::from_utf8_lossy(&child.stderr)
    );
    assert_eq!(frame_md5(&ff, &output).len(), 30);
    let ffprobe = std::env::var_os("AERO_FFPROBE")
        .map(PathBuf::from)
        .unwrap_or_else(|| "ffprobe".into());
    let probe = Command::new(ffprobe)
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=r_frame_rate,duration",
            "-of",
            "csv=p=0",
        ])
        .arg(&output)
        .output()
        .expect("launch ffprobe");
    assert!(probe.status.success());
    let s = String::from_utf8_lossy(&probe.stdout);
    assert!(s.contains("30000/1001"), "{s}");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn ffmpeg_deep_seek_is_frame_exact() {
    let Some(ff) = ffmpeg() else { return };
    if Command::new(&ff).arg("-version").output().is_err() {
        return;
    }
    let dir = tmp();
    let source = dir.join("long.mkv");
    run(
        &ff,
        &[
            "-v".into(),
            "error".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "testsrc2=size=32x32:rate=30000/1001".into(),
            "-frames:v".into(),
            "2000".into(),
            "-c:v".into(),
            "ffv1".into(),
            "-g".into(),
            "60".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            source.to_string_lossy().into_owned(),
        ],
    );
    let rate = FrameRate::Fps29_97;
    let first = 1700i64;
    let count = 15i64;
    let segment = RenderSegment {
        clip_id: ClipId(1),
        media_id: MediaId(1),
        source_in: ExactTime::new(i128::from(first) * 1001, 30_000).unwrap(),
        source_out: ExactTime::new(i128::from(first + count) * 1001, 30_000).unwrap(),
        seq_start: SeqTime::ZERO,
        duration: SeqTime(count * rate.frame_flicks()),
        source_first_frame: first,
        source_end_frame: first + count,
        source_spare: ExactTime::ZERO,
        sequence_first_frame: 0,
        frame_count: count as u64,
        speed_pct: 100,
        muted: false,
        audio_gain_db: 0.0,
        audio_fade_in: SeqTime::ZERO,
        audio_fade_out: SeqTime::ZERO,
        transition_in_frames: 0,
        transition_kind: aero_core::model::TransitionKind::Fade,
        look: Default::default(),
        ramp: Default::default(),
        motion: Default::default(),
        effect: Default::default(),
        effect_range: None,
        adjust: Default::default(),
        focus: 500,
    };
    let graph = RenderGraph {
        frame_rate: Rational32::new(30_000, 1001),
        resolution: OutputResolution {
            width: 32,
            height: 32,
        },
        segments: vec![segment],
        total_frames: count as u64,
        look: Default::default(),
        adjust: Default::default(),
        finish: Default::default(),
        titles: Vec::new(),
        sounds: Vec::new(),
        graphics: Vec::new(),
    };
    let mut media = vec![descriptor(
        &source,
        Rational32::new(30_000, 1001),
        Rational32::new(1, 30_000),
    )];
    media[0].frame_count = 2000;
    let script = dir.join("deep.filter");
    let output = dir.join("deep.mkv");
    let mut spec = build_spec(
        &graph,
        &media,
        &Resolver,
        RenderSettings::Export1080p,
        ff.clone(),
        &script,
        &output,
        Encoder::Libx264,
        AudioMode::Silent,
    )
    .unwrap();
    force_software_decode(&mut spec);
    for i in 0..spec.args.len() {
        if spec.args[i] == "libx264" {
            spec.args[i] = "ffv1".into()
        }
        if spec.args[i] == "mp4" {
            spec.args[i] = "matroska".into()
        }
    }
    let child = Command::new(&spec.program)
        .args(&spec.args)
        .output()
        .unwrap();
    assert!(
        child.status.success(),
        "{}",
        String::from_utf8_lossy(&child.stderr)
    );
    let oracle_script = dir.join("deep-oracle.filter");
    std::fs::write(&oracle_script,format!("[0:v]trim=start_frame={first}:end_frame={},setpts=PTS-STARTPTS,scale=32:32,fps=30000/1001,format=yuv420p[out]\n",first+count)).unwrap();
    let oracle = dir.join("deep-oracle.mkv");
    run(
        &ff,
        &[
            "-v".into(),
            "error".into(),
            "-i".into(),
            source.to_string_lossy().into_owned(),
            "-/filter_complex".into(),
            oracle_script.to_string_lossy().into_owned(),
            "-map".into(),
            "[out]".into(),
            "-c:v".into(),
            "ffv1".into(),
            "-color_primaries".into(),
            "bt709".into(),
            "-color_trc".into(),
            "bt709".into(),
            "-colorspace".into(),
            "bt709".into(),
            oracle.to_string_lossy().into_owned(),
        ],
    );
    let actual = frame_md5(&ff, &output);
    let expected = frame_md5(&ff, &oracle);
    assert_eq!(actual.len(), count as usize);
    assert_eq!(actual, expected);
    let _ = std::fs::remove_dir_all(dir);
}

/// Export `seq_frames` programme frames of `source` (30 fps, 32x32) starting at
/// source frame `first`, spanning `span` source frames, and return frame hashes.
#[allow(clippy::too_many_arguments)]
fn export_speed(
    ff: &Path,
    dir: &Path,
    source: &Path,
    name: &str,
    first: i64,
    span: i64,
    seq_frames: i64,
    speed_pct: u32,
) -> Vec<String> {
    let frames = (first, span, seq_frames);
    export_ramp(ff, dir, source, name, frames, speed_pct, SpeedRamp::None)
}

/// `span` is rounded up when the clip ends inside a frame of the video.
fn export_ramp(
    ff: &Path,
    dir: &Path,
    source: &Path,
    name: &str,
    (first, span, seq_frames): (i64, i64, i64),
    speed_pct: u32,
    ramp: SpeedRamp,
) -> Vec<String> {
    let rate = FrameRate::Fps30;
    let used = i128::from(seq_frames) * i128::from(speed_pct);
    let segment = RenderSegment {
        clip_id: ClipId(1),
        media_id: MediaId(1),
        source_in: ExactTime::new(i128::from(first), 30).unwrap(),
        source_out: ExactTime::new(i128::from(first + span), 30).unwrap(),
        seq_start: SeqTime::ZERO,
        duration: SeqTime(seq_frames * rate.frame_flicks()),
        source_first_frame: first,
        source_end_frame: first + span,
        source_spare: ExactTime::new(i128::from(span) * 100 - used, 100).unwrap(),
        sequence_first_frame: 0,
        frame_count: seq_frames as u64,
        speed_pct,
        muted: false,
        audio_gain_db: 0.0,
        audio_fade_in: SeqTime::ZERO,
        audio_fade_out: SeqTime::ZERO,
        transition_in_frames: 0,
        transition_kind: aero_core::model::TransitionKind::Fade,
        look: Default::default(),
        ramp,
        motion: Default::default(),
        effect: Default::default(),
        effect_range: None,
        adjust: Default::default(),
        focus: 500,
    };
    let graph = RenderGraph {
        frame_rate: Rational32::new(30, 1),
        resolution: OutputResolution {
            width: 32,
            height: 32,
        },
        segments: vec![segment],
        total_frames: seq_frames as u64,
        look: Default::default(),
        adjust: Default::default(),
        finish: Default::default(),
        titles: Vec::new(),
        sounds: Vec::new(),
        graphics: Vec::new(),
    };
    let mut media = vec![descriptor(
        source,
        Rational32::new(30, 1),
        Rational32::new(1, 30),
    )];
    media[0].frame_count = 300;
    let output = dir.join(format!("{name}.mkv"));
    let mut spec = build_spec(
        &graph,
        &media,
        &Resolver,
        RenderSettings::Export1080p,
        ff.to_path_buf(),
        &dir.join(format!("{name}.filter")),
        &output,
        Encoder::Libx264,
        AudioMode::Silent,
    )
    .unwrap();
    force_software_decode(&mut spec);
    for i in 0..spec.args.len() {
        if spec.args[i] == "libx264" {
            spec.args[i] = "ffv1".into()
        }
        if spec.args[i] == "mp4" {
            spec.args[i] = "matroska".into()
        }
    }
    let child = Command::new(&spec.program)
        .args(&spec.args)
        .output()
        .unwrap();
    assert!(
        child.status.success(),
        "{}",
        String::from_utf8_lossy(&child.stderr)
    );
    frame_md5(ff, &output)
}

/// Constant speed keeps the programme length and picks the right source frames:
/// 2x takes every second frame, 3x every third. The oracle is the same pipeline
/// at normal speed over the whole source.
#[test]
fn ffmpeg_constant_speed_selects_the_expected_source_frames() {
    let Some(ff) = ffmpeg() else { return };
    if Command::new(&ff).arg("-version").output().is_err() {
        return;
    }
    let dir = tmp();
    let source = dir.join("speed.nut");
    run(
        &ff,
        &[
            "-v".into(),
            "error".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "color=c=gray:size=32x32:rate=30,geq=lum=16+mod(N*3\\,200):cb=128:cr=128".into(),
            "-frames:v".into(),
            "300".into(),
            "-c:v".into(),
            "ffv1".into(),
            "-g".into(),
            "30".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            source.to_string_lossy().into_owned(),
        ],
    );
    let all = export_speed(&ff, &dir, &source, "all", 0, 300, 300, 100);
    assert_eq!(all.len(), 300);
    let distinct: std::collections::HashSet<_> = all[60..120].iter().collect();
    assert_eq!(distinct.len(), 60, "source frames must be distinct");
    let (first, seq_frames) = (60i64, 30i64);
    for (speed_pct, span) in [(200u32, 60i64), (300, 90)] {
        let got = export_speed(
            &ff,
            &dir,
            &source,
            &format!("speed{speed_pct}"),
            first,
            span,
            seq_frames,
            speed_pct,
        );
        assert_eq!(got.len(), seq_frames as usize, "speed {speed_pct}");
        let picked: Vec<Option<usize>> = got
            .iter()
            .map(|g| all.iter().position(|a| a == g))
            .collect();
        let expected: Vec<Option<usize>> = (0..seq_frames)
            .map(|j| {
                // Of three frames the middle one.
                let step = i64::from(speed_pct) / 100;
                Some((first + j * step + step / 3) as usize)
            })
            .collect();
        assert_eq!(picked, expected, "speed {speed_pct}");
    }
}

/// Which moment of the source every picture of an export shows, in thousandths
/// of a frame, from a source that gets brighter by three steps a frame.
fn moments(ff: &Path, file: &Path, dark: i64) -> Vec<i64> {
    let out = ffmpeg_command(
        ff,
        ["-v", "error", "-i"]
            .into_iter()
            .map(std::ffi::OsString::from)
            .chain(std::iter::once(file.as_os_str().to_owned()))
            .chain(
                ["-vf", "format=yuv420p,extractplanes=y", "-f", "rawvideo"]
                    .into_iter()
                    .chain(["-pix_fmt", "gray", "-"])
                    .map(std::ffi::OsString::from),
            ),
    )
    .output()
    .unwrap();
    assert!(out.status.success());
    out.stdout
        .chunks(32 * 32)
        .map(|picture| {
            let light: i64 = picture.iter().map(|v| i64::from(*v)).sum();
            dark * 1000 + (light * 1000 / 1024 - 16_000) / 3
        })
        .collect()
}

/// Most speeds end a clip inside a frame of its video. The film still has its
/// exact number of frames, and they pass evenly: a picture between two frames
/// of the video is mixed from both and does not jump to one of them.
#[test]
fn ffmpeg_plays_any_speed() {
    let Some(ff) = ffmpeg() else { return };
    if Command::new(&ff).arg("-version").output().is_err() {
        return;
    }
    let dir = tmp();
    let source = dir.join("any-speed.nut");
    let mut args: Vec<String> = ["-v", "error", "-f", "lavfi", "-i"]
        .map(String::from)
        .to_vec();
    let (first, dark) = (60_i64, 58_i64);
    args.push(format!(
        "color=c=gray:size=32x32:rate=30,geq=lum=clip(16+(N-{dark})*3\\,16\\,235):cb=128:cr=128"
    ));
    args.extend(
        [
            "-frames:v",
            "300",
            "-c:v",
            "ffv1",
            "-g",
            "30",
            "-pix_fmt",
            "yuv420p",
        ]
        .map(String::from),
    );
    args.push(source.to_string_lossy().into_owned());
    run(&ff, &args);
    let own = SpeedRamp::Own(SpeedCurve([100, 100, 60, 40, 35, 40, 60, 100, 100]));
    for (percent, ramp) in [
        (135_i64, SpeedRamp::None),
        (150, SpeedRamp::None),
        (85, SpeedRamp::None),
        (50, SpeedRamp::None),
        (25, SpeedRamp::None),
        (220, SpeedRamp::None),
        (220, own),
        (135, SpeedRamp::SpeedUp),
        (135, SpeedRamp::Dip),
        (135, SpeedRamp::Freeze),
    ] {
        let frames = 31_i64;
        let span = (frames * percent + 99) / 100;
        let name = format!("any{percent}{ramp:?}").replace(|c: char| !c.is_alphanumeric(), "");
        let got = export_ramp(
            &ff,
            &dir,
            &source,
            &name,
            (first, span, frames),
            u32::try_from(percent).unwrap(),
            ramp,
        );
        assert_eq!(got.len(), frames as usize, "{percent} {ramp:?}");
        let seen: Vec<i64> = moments(&ff, &dir.join(format!("{name}.mkv")), dark)
            .iter()
            .map(|m| m - first * 1000)
            .collect();
        let steps: Vec<i64> = seen.windows(2).map(|w| w[1] - w[0]).collect();
        // One step of brightness is a third of a frame.
        assert!(
            steps.iter().all(|s| *s >= -340),
            "{percent} {ramp:?}: {seen:?}"
        );
        assert!(
            (-340..=1500).contains(&seen[0]),
            "{percent} {ramp:?}: {seen:?}"
        );
        let last = *seen.last().unwrap();
        assert!(
            last <= (span + 1) * 1000 && last + percent * 25 >= (span - 2) * 1000,
            "{percent} {ramp:?}: {seen:?}"
        );
        if ramp == SpeedRamp::None {
            for (i, moment) in (0_i64..).zip(&seen) {
                // The middle of the time in which the picture is taken.
                let wanted = i * percent * 10 + percent * 5 / 2;
                assert!((moment - wanted).abs() <= 500, "{percent}: {seen:?}");
            }
            let even = |s: &i64| (s - percent * 10).abs() <= 700;
            assert!(steps.iter().all(even), "{percent}: {steps:?}");
        }
    }
}

/// Every transition and every look must produce a valid FFmpeg graph that
/// renders the model's frame count; a wrong filter name or option fails here.
#[test]
fn ffmpeg_renders_every_transition_and_look() {
    let Some(ff) = ffmpeg() else { return };
    if Command::new(&ff).arg("-version").output().is_err() {
        return;
    }
    let dir = tmp();
    let source = dir.join("fx-source.nut");
    run(
        &ff,
        &[
            "-v".into(),
            "error".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "testsrc2=size=64x64:rate=30".into(),
            "-frames:v".into(),
            "90".into(),
            "-c:v".into(),
            "ffv1".into(),
            source.to_string_lossy().into_owned(),
        ],
    );
    let rate = Rational32::new(30, 1);
    let render_with = |kind: aero_core::model::TransitionKind,
                       look: aero_core::model::CreativeLook,
                       change: &dyn Fn(&mut RenderSegment),
                       name: &str| {
        let segment = |first: i64, count: i64, transition| RenderSegment {
            clip_id: ClipId(1),
            media_id: MediaId(1),
            source_in: ExactTime::new(i128::from(first), 30).unwrap(),
            source_out: ExactTime::new(i128::from(first + count), 30).unwrap(),
            seq_start: SeqTime(first * FrameRate::Fps30.frame_flicks()),
            duration: SeqTime(count * FrameRate::Fps30.frame_flicks()),
            source_first_frame: first,
            source_end_frame: first + count,
            source_spare: ExactTime::ZERO,
            sequence_first_frame: first,
            frame_count: count as u64,
            speed_pct: 100,
            muted: false,
            audio_gain_db: 0.0,
            audio_fade_in: SeqTime::ZERO,
            audio_fade_out: SeqTime::ZERO,
            transition_in_frames: transition,
            transition_kind: kind,
            look: Default::default(),
            ramp: Default::default(),
            motion: Default::default(),
            effect: Default::default(),
            effect_range: None,
            adjust: Default::default(),
            focus: 500,
        };
        let mut graph = RenderGraph {
            frame_rate: rate,
            resolution: OutputResolution {
                width: 64,
                height: 64,
            },
            segments: vec![segment(0, 30, 0), segment(30, 30, 0), segment(60, 30, 10)],
            total_frames: 90,
            look,
            adjust: Default::default(),
            finish: Default::default(),
            titles: Vec::new(),
            sounds: Vec::new(),
            graphics: Vec::new(),
        };
        // One after a hard cut and one that a transition blends in.
        graph.segments[1..].iter_mut().for_each(change);
        let media = vec![descriptor(&source, rate, Rational32::new(1, 30))];
        let output = dir.join(format!("{name}.mkv"));
        let mut spec = build_spec(
            &graph,
            &media,
            &Resolver,
            RenderSettings::Export1080p,
            ff.clone(),
            &dir.join(format!("{name}.filter")),
            &output,
            Encoder::Libx264,
            AudioMode::Silent,
        )
        .unwrap();
        force_software_decode(&mut spec);
        for arg in &mut spec.args {
            if arg == "libx264" {
                *arg = "ffv1".into();
            }
            if arg == "mp4" {
                *arg = "matroska".into();
            }
        }
        let child = ffmpeg_command(&spec.program, spec.args.clone())
            .current_dir(spec.cwd.as_ref().unwrap())
            .output()
            .unwrap();
        assert!(
            child.status.success(),
            "{name}: {}",
            String::from_utf8_lossy(&child.stderr)
        );
        assert_eq!(frame_md5(&ff, &output).len(), 90, "{name}");
    };
    let render = |kind, look, name: &str| render_with(kind, look, &|_| {}, name);
    for kind in aero_core::model::TransitionKind::ALL {
        render(
            kind,
            Default::default(),
            &format!("t-{}", kind.xfade_name().unwrap_or("own")),
        );
    }
    for look in aero_core::model::CreativeLook::ALL {
        render(Default::default(), look, &format!("l-{look:?}"));
    }
    use aero_core::style::{ClipEffect, ClipMotion, SpeedRamp};
    let clip = |change: &dyn Fn(&mut RenderSegment), name: &str| {
        render_with(Default::default(), Default::default(), change, name);
    };
    for effect in ClipEffect::ALL {
        clip(&|s| s.effect = effect, &format!("e-{effect:?}"));
    }
    for motion in ClipMotion::ALL {
        clip(&|s| s.motion = motion, &format!("m-{motion:?}"));
    }
    for ramp in SpeedRamp::ALL {
        clip(&|s| s.ramp = ramp, &format!("r-{ramp:?}"));
    }
    // An effect together with a move that turns.
    clip(
        &|s| {
            s.effect = ClipEffect::Shake;
            s.motion = ClipMotion::RollLeft;
        },
        "shaken-roll",
    );
    let _ = std::fs::remove_dir_all(dir);
}

/// Where the bright dot is in one frame, in shares of the picture.
#[allow(clippy::float_arithmetic, reason = "where something is in a picture")]
fn dot(pixels: &[u8], (width, height): (usize, usize)) -> (f64, f64) {
    let (mut x, mut y, mut n) = (0.0, 0.0, 0.0);
    for (i, _) in pixels.iter().enumerate().filter(|(_, v)| **v > 128) {
        x += (i % width) as f64 + 0.5;
        y += (i / width) as f64 + 0.5;
        n += 1.0;
    }
    assert!(n > 0.0, "the dot left the picture");
    (x / n / width as f64, y / n / height as f64)
}

/// A dot at 70 and 30 percent of the picture is where the camera goes to, so it
/// ends in the middle, and the way there is the one the preview shows.
#[test]
fn the_camera_goes_to_the_marked_place() {
    use aero_core::{
        graphic::Spot,
        style::{ClipMotion, Closer, CloserWay},
    };
    let Some(ff) = ffmpeg() else { return };
    if Command::new(&ff).arg("-version").output().is_err() {
        return;
    }
    let dir = tmp();
    let source = dir.join("source.mkv");
    run(
        &ff,
        &[
            "-y".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "color=black:s=640x360:r=30,format=gray,drawbox=x=440:y=100:w=16:h=16:c=white:t=fill"
                .into(),
            "-frames:v".into(),
            "150".into(),
            "-c:v".into(),
            "ffv1".into(),
            source.to_string_lossy().into_owned(),
        ],
    );
    let rate = Rational32::new(30, 1);
    let ways = CloserWay::ALL.map(|way| (way, false));
    let segments: Vec<RenderSegment> = ways
        .into_iter()
        .chain([(CloserWay::Return, true)])
        .zip((0..).step_by(30))
        .map(|((way, quick), first)| RenderSegment {
            clip_id: ClipId(1),
            media_id: MediaId(1),
            source_in: ExactTime::new(i128::from(first), 30).unwrap(),
            source_out: ExactTime::new(i128::from(first + 30), 30).unwrap(),
            seq_start: SeqTime(first * FrameRate::Fps30.frame_flicks()),
            duration: SeqTime(30 * FrameRate::Fps30.frame_flicks()),
            source_first_frame: first,
            source_end_frame: first + 30,
            source_spare: ExactTime::ZERO,
            sequence_first_frame: first,
            frame_count: 30,
            speed_pct: 100,
            muted: false,
            audio_gain_db: 0.0,
            audio_fade_in: SeqTime::ZERO,
            audio_fade_out: SeqTime::ZERO,
            transition_in_frames: 0,
            transition_kind: Default::default(),
            look: Default::default(),
            ramp: Default::default(),
            motion: ClipMotion::To(Closer {
                spot: Spot { x: 7000, y: 3000 },
                zoom: 200,
                way,
                quick,
            }),
            effect: Default::default(),
            effect_range: None,
            adjust: Default::default(),
            focus: 500,
        })
        .collect();
    let graph = RenderGraph {
        frame_rate: rate,
        resolution: OutputResolution {
            width: 320,
            height: 180,
        },
        segments,
        total_frames: 150,
        look: Default::default(),
        adjust: Default::default(),
        finish: Default::default(),
        titles: Vec::new(),
        sounds: Vec::new(),
        graphics: Vec::new(),
    };
    let mut video = descriptor(&source, rate, Rational32::new(1, 30));
    video.resolution = Resolution {
        width: 640,
        height: 360,
    };
    let output = dir.join("closer.mp4");
    let mut spec = build_spec(
        &graph,
        &[video],
        &Resolver,
        RenderSettings::Export1080p,
        ff.clone(),
        &dir.join("closer.filter"),
        &output,
        Encoder::Libx264,
        AudioMode::Silent,
    )
    .unwrap();
    force_software_decode(&mut spec);
    let child = ffmpeg_command(&spec.program, spec.args.clone())
        .current_dir(spec.cwd.as_ref().unwrap())
        .output()
        .unwrap();
    assert!(
        child.status.success(),
        "{}",
        String::from_utf8_lossy(&child.stderr)
    );
    let raw = std::process::Command::new(&ff)
        .args(["-v", "error", "-i"])
        .arg(&output)
        .args(["-f", "rawvideo", "-pix_fmt", "gray", "-"])
        .output()
        .unwrap()
        .stdout;
    let frames: Vec<&[u8]> = raw.chunks(320 * 180).collect();
    assert_eq!(frames.len(), 150);
    let (whole, near) = ((0.7, 0.3), (0.5, 0.5));
    for (frame, what, (x, y)) in [
        (0, "in, start", whole),
        (29, "in, end", near),
        (30, "out, start", near),
        (59, "out, end", whole),
        (60, "return, start", whole),
        (75, "return, middle", near),
        (89, "return, end", whole),
        (90, "stay, start", near),
        (119, "stay, end", near),
        (122, "quick, before", whole),
        (135, "quick, middle", near),
        (148, "quick, after", whole),
    ] {
        let seen = dot(frames[frame], (320, 180));
        assert!(
            (seen.0 - x).abs() < 0.006 && (seen.1 - y).abs() < 0.01,
            "{what}: {seen:?}"
        );
    }
    // On its way it goes straight and never back.
    let way: Vec<f64> = (0..30).map(|i| dot(frames[i], (320, 180)).0).collect();
    assert!(way.windows(2).all(|w| w[1] < w[0] + 0.002), "{way:?}");
    // The same moment as in the test of the preview.
    let part = dot(frames[10], (320, 180));
    assert!((part.0 - 0.6580).abs() < 0.006, "{part:?}");
    let _ = std::fs::remove_dir_all(dir);
}

/// A picture saved from the film is the same frame an export has, also inside
/// a transition, a fade or a title.
#[test]
fn one_picture_is_the_frame_of_the_export() {
    use aero_core::{
        model::TransitionKind,
        style::{Bars, ClipEffect, ClipMotion, ColorAdjust, Finish, SpeedRamp, TitleDesign},
    };
    let Some(ff) = ffmpeg() else { return };
    if Command::new(&ff).arg("-version").output().is_err() {
        return;
    }
    let dir = tmp();
    let source = dir.join("source.mkv");
    let make = "testsrc2=size=320x180:rate=30 -frames:v 400 -pix_fmt yuv420p -c:v ffv1";
    let mut args: Vec<String> = ["-y", "-f", "lavfi", "-i"].map(String::from).to_vec();
    args.extend(make.split(' ').map(String::from));
    args.push(source.to_string_lossy().into_owned());
    run(&ff, &args);
    let rate = Rational32::new(30, 1);
    let kinds = [
        (TransitionKind::Dissolve, 0),
        (TransitionKind::Dissolve, 12),
        (TransitionKind::WhipLeft, 12),
        (TransitionKind::Dissolve, 0),
    ];
    let segments: Vec<RenderSegment> = kinds
        .into_iter()
        .zip((0..).step_by(45))
        .map(|((kind, blend), first)| RenderSegment {
            effect_range: None,
            clip_id: ClipId(1 + first as u64),
            media_id: MediaId(1),
            source_in: ExactTime::new(i128::from(first * 2), 30).unwrap(),
            source_out: ExactTime::new(i128::from(first * 2 + 45), 30).unwrap(),
            seq_start: SeqTime(first * FrameRate::Fps30.frame_flicks()),
            duration: SeqTime(45 * FrameRate::Fps30.frame_flicks()),
            source_first_frame: first * 2,
            source_end_frame: first * 2 + 45,
            source_spare: ExactTime::ZERO,
            sequence_first_frame: first,
            frame_count: 45,
            speed_pct: 100,
            muted: false,
            audio_gain_db: 0.0,
            audio_fade_in: SeqTime::ZERO,
            audio_fade_out: SeqTime::ZERO,
            transition_in_frames: blend,
            transition_kind: kind,
            look: Default::default(),
            ramp: if first == 45 {
                SpeedRamp::Dip
            } else {
                SpeedRamp::None
            },
            motion: ClipMotion::PushIn,
            effect: if first == 90 {
                ClipEffect::Dream
            } else {
                ClipEffect::None
            },
            adjust: ColorAdjust {
                temperature: 20,
                ..Default::default()
            },
            focus: 500,
        })
        .collect();
    let graph = RenderGraph {
        frame_rate: rate,
        resolution: OutputResolution {
            width: 320,
            height: 180,
        },
        segments,
        total_frames: 180,
        look: Default::default(),
        adjust: Default::default(),
        finish: Finish {
            vignette: 40,
            bars: Bars::Cinema,
            fade_in_frames: 20,
            fade_out_frames: 30,
            ..Default::default()
        },
        titles: vec![aero_api::TimelineTitle {
            clip_id: ClipId(900),
            text: "Leto".into(),
            design: TitleDesign::default(),
            sequence_start: SeqTime(60 * FrameRate::Fps30.frame_flicks()),
            duration: SeqTime(60 * FrameRate::Fps30.frame_flicks()),
            protected: false,
        }],
        sounds: Vec::new(),
        graphics: Vec::new(),
    };
    let media = [descriptor(&source, rate, Rational32::new(1, 30))];
    let output = dir.join("film.mkv");
    let mut spec = build_spec(
        &graph,
        &media,
        &Resolver,
        RenderSettings::Export1080p,
        ff.clone(),
        &dir.join("film.filter"),
        &output,
        Encoder::Libx264,
        AudioMode::Silent,
    )
    .unwrap();
    force_software_decode(&mut spec);
    for arg in &mut spec.args {
        match arg.to_str() {
            Some("libx264") => *arg = "ffv1".into(),
            Some("mp4") => *arg = "matroska".into(),
            _ => {}
        }
    }
    let film = ffmpeg_command(&spec.program, spec.args.clone())
        .current_dir(spec.cwd.as_ref().unwrap())
        .output()
        .unwrap();
    assert!(film.status.success());
    let raw = |input: &Path, chain: &str| {
        Command::new(&ff)
            .args(["-v", "error", "-i"])
            .arg(input)
            .args(["-vf", chain, "-frames:v", "1", "-f", "rawvideo", "-"])
            .output()
            .unwrap()
            .stdout
    };
    // In the fade, plain, in both transitions, under the title, in the end.
    for frame in [6, 30, 50, 70, 94, 110, 140, 165, 179] {
        let picture = dir.join(format!("{frame}.jpg"));
        aero_render::render_picture(
            &aero_media::runner::SystemRunner,
            &graph,
            &media,
            &Resolver,
            ff.clone(),
            frame,
            &picture,
            None,
        )
        .unwrap();
        let seen = raw(&picture, "format=yuvj444p");
        let film = raw(
            &output,
            &format!(
                "select=eq(n\\,{frame}),scale=in_color_matrix=bt709:in_range=limited:out_color_matrix=bt601:out_range=full:flags=lanczos+accurate_rnd+full_chroma_int,format=yuvj444p"
            ),
        );
        assert_eq!((seen.len(), film.len()), (320 * 180 * 3, 320 * 180 * 3));
        let apart = |film: &[u8]| {
            let sum: u64 = seen
                .iter()
                .zip(film)
                .map(|(a, b)| u64::from(a.abs_diff(*b)))
                .sum();
            sum as f64 / seen.len() as f64
        };
        assert!(apart(&film) < 2.5, "frame {frame}: {}", apart(&film));
    }
    assert!(!dir.join("6.jpg.work").exists());
    let _ = std::fs::remove_dir_all(dir);
}
