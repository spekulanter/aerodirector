use aero_api::{MediaDescriptor, Resolution};
use aero_core::{
    ids::MediaId,
    source::ExactTime,
    time::{FrameRate, Rational32, SeqTime, SrcTime},
};
use aero_media::runner::ProcessSpec;
use aero_render::{
    AudioMode, Encoder, MediaResolver, OutputResolution, RenderGraph, RenderSegment,
    RenderSettings, TitleOverlay, build_spec,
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
    let out = Command::new(program)
        .args(args)
        .output()
        .expect("launch ffmpeg");
    assert!(
        out.status.success(),
        "ffmpeg failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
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
        srt_path: None,
    }
}
fn frame_md5(program: &Path, input: &Path) -> Vec<String> {
    let out = Command::new(program)
        .args(["-v", "error", "-i"])
        .arg(input)
        .args(["-f", "framemd5", "-"])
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
    let p = std::env::temp_dir().join(format!(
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
        media_id: MediaId(1),
        source_in: ExactTime::new(i128::from(first), 30).unwrap(),
        source_out: ExactTime::new(i128::from(first + count), 30).unwrap(),
        seq_start: SeqTime(first * FrameRate::Fps30.frame_flicks()),
        duration: SeqTime(count * FrameRate::Fps30.frame_flicks()),
        source_first_frame: first,
        source_end_frame: first + count,
        sequence_first_frame: first,
        frame_count: count as u64,
        audio_gain_db: 0.0,
        audio_fade_in: SeqTime::ZERO,
        audio_fade_out: SeqTime::ZERO,
        transition_in_frames: transition,
    };
    let graph = RenderGraph {
        frame_rate: rate,
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![segment(0, 30, 0), segment(30, 30, 24)],
        // Correct dissolve contract: xfade overlaps the previous clip.
        // offset_frames = prev_frames - transition = 30 - 24 = 6 frames.
        // offset_secs = 6 frames / 30 fps = 0.2 seconds.
        // output = offset + transition = 6 + 24 = 30 from first xfade step,
        // plus remaining second-clip frames: 30 - 24 = 6.
        // Total = 30 + 6 = 36 = sum(frame_counts) - sum(transitions) = 60 - 24.
        title_overlays: Vec::new(),
        total_frames: 36,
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
    let child = Command::new(&spec.program)
        .args(&spec.args)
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
    // xfade offset is in SECONDS, not frames: 6 frames / 30 fps = 0.2s
    assert!(filter.contains("offset=0.2"));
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
            media_id: MediaId(1),
            source_in: ExactTime::new(i128::from(first) * 1001, 30_000).unwrap(),
            source_out: ExactTime::new(i128::from(first + 10) * 1001, 30_000).unwrap(),
            seq_start: SeqTime(seq * ffps),
            duration: SeqTime(10 * ffps),
            source_first_frame: first,
            source_end_frame: first + 10,
            sequence_first_frame: seq,
            frame_count: 10,
            audio_gain_db: 0.0,
            audio_fade_in: SeqTime::ZERO,
            audio_fade_out: SeqTime::ZERO,
            transition_in_frames: 0,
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
        title_overlays: Vec::new(),
        total_frames: 30,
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
        media_id: MediaId(1),
        source_in: ExactTime::ZERO,
        source_out: ExactTime::new(1001, 1000).unwrap(),
        seq_start: SeqTime::ZERO,
        duration: SeqTime(frames * FrameRate::Fps29_97.frame_flicks()),
        source_first_frame: 0,
        source_end_frame: 60,
        sequence_first_frame: 0,
        frame_count: 30,
        audio_gain_db: 0.0,
        audio_fade_in: SeqTime::ZERO,
        audio_fade_out: SeqTime::ZERO,
        transition_in_frames: 0,
    };
    let graph = RenderGraph {
        frame_rate: Rational32::new(30_000, 1001),
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![segment],
        title_overlays: Vec::new(),
        total_frames: 30,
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
    let child = Command::new(&spec.program)
        .args(&spec.args)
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
        media_id: MediaId(1),
        source_in: ExactTime::new(i128::from(first) * 1001, 30_000).unwrap(),
        source_out: ExactTime::new(i128::from(first + count) * 1001, 30_000).unwrap(),
        seq_start: SeqTime::ZERO,
        duration: SeqTime(count * rate.frame_flicks()),
        source_first_frame: first,
        source_end_frame: first + count,
        sequence_first_frame: 0,
        frame_count: count as u64,
        audio_gain_db: 0.0,
        audio_fade_in: SeqTime::ZERO,
        audio_fade_out: SeqTime::ZERO,
        transition_in_frames: 0,
    };
    let graph = RenderGraph {
        frame_rate: Rational32::new(30_000, 1001),
        resolution: OutputResolution {
            width: 32,
            height: 32,
        },
        segments: vec![segment],
        title_overlays: Vec::new(),
        total_frames: count as u64,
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

/// Captions (including characters FFmpeg treats specially and a second line)
/// draw only inside their frame range and leave every other frame untouched.
#[test]
fn ffmpeg_captions_change_only_their_frames() {
    let Some(ff) = ffmpeg() else { return };
    if Command::new(&ff).arg("-version").output().is_err() {
        return;
    }
    let dir = tmp();
    let source = dir.join("caption-source.mkv");
    run(
        &ff,
        &[
            "-v".into(),
            "error".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "testsrc2=size=64x64:rate=25".into(),
            "-frames:v".into(),
            "50".into(),
            "-c:v".into(),
            "ffv1".into(),
            source.to_string_lossy().into_owned(),
        ],
    );
    let rate = Rational32::new(25, 1);
    let graph = |title_overlays| RenderGraph {
        frame_rate: rate,
        resolution: OutputResolution {
            width: 64,
            height: 64,
        },
        segments: vec![RenderSegment {
            media_id: MediaId(1),
            source_in: ExactTime::ZERO,
            source_out: ExactTime::new(50, 25).unwrap(),
            seq_start: SeqTime::ZERO,
            duration: SeqTime(50 * FrameRate::Fps25.frame_flicks()),
            source_first_frame: 0,
            source_end_frame: 50,
            sequence_first_frame: 0,
            frame_count: 50,
            audio_gain_db: 0.0,
            audio_fade_in: SeqTime::ZERO,
            audio_fade_out: SeqTime::ZERO,
            transition_in_frames: 0,
        }],
        title_overlays,
        total_frames: 50,
    };
    let media = vec![descriptor(&source, rate, Rational32::new(1, 25))];
    let render = |name: &str, overlays: Vec<TitleOverlay>| {
        let script = dir.join(format!("{name}.filter"));
        let output = dir.join(format!("{name}.mkv"));
        let mut spec = build_spec(
            &graph(overlays),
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
        let child = Command::new(&spec.program)
            .args(&spec.args)
            .output()
            .unwrap();
        assert!(
            child.status.success(),
            "{}",
            String::from_utf8_lossy(&child.stderr)
        );
        frame_md5(&ff, &output)
    };
    let plain = render("plain", Vec::new());
    let captioned = render(
        "captioned",
        vec![TitleOverlay {
            text: "100% it's: a\\b\n%{n}".into(),
            sequence_first_frame: 10,
            frame_count: 10,
        }],
    );
    assert_eq!(plain.len(), 50);
    assert_eq!(captioned.len(), 50);
    for n in 0..50 {
        let inside = (10..20).contains(&n);
        assert_eq!(plain[n] != captioned[n], inside, "frame {n}");
    }
    let _ = std::fs::remove_dir_all(dir);
}
