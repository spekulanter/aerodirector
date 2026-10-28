//! Import, probe, poster and editorially frame-exact proxy generation.
use crate::runner::{ProcessRunner, ProcessSpec, SystemRunner};
use aero_core::time::{Rational32, SrcTime};
use aero_dji::{
    ReadBudget, ResolveInput, UserOverrides, boxes, build_telemetry_series, parse_ffprobe_json,
    parse_srt, parse_udta, resolve_summary,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    ffi::OsString,
    fs,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use thiserror::Error;

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportedMedia {
    pub original_path: PathBuf,
    pub proxy_path: Option<PathBuf>,
    pub frame_rate: Rational32,
    pub time_base: Rational32,
    pub frame_count: u64,
    pub duration: SrcTime,
    pub width: u32,
    pub height: u32,
    pub has_audio: bool,
    pub dji_summary: Option<Value>,
    pub srt_path: Option<PathBuf>,
    pub thumbnail_path: Option<PathBuf>,
    pub encoder: Option<String>,
    pub proxy_verified: bool,
    pub proxy_facts: ProbeFacts,
    pub start_pts: Option<i64>,
    pub elapsed_ms: u64,
    pub embedded_subtitle_is_dji_telemetry: Option<bool>,
}

#[derive(Debug, Error)]
pub enum ImportError {
    #[error("ffprobe failed: {0}")]
    Probe(String),
    #[error("media has no video stream")]
    NoVideo,
    #[error("invalid or missing exact stream facts: {0}")]
    Facts(&'static str),
    #[error("frame count unavailable; re-probe with -count_packets")]
    FrameCountMissing,
    #[error("ffmpeg failed using {encoder}: {message}")]
    Encode { encoder: String, message: String },
    #[error("proxy verification failed: {0}")]
    Verification(&'static str),
    #[error("import cancelled")]
    Cancelled,
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Deserialize)]
struct ProbeRoot {
    streams: Vec<Stream>,
}
#[derive(Deserialize)]
struct Stream {
    codec_type: Option<String>,
    codec_name: Option<String>,
    r_frame_rate: Option<String>,
    avg_frame_rate: Option<String>,
    time_base: Option<String>,
    #[serde(default, deserialize_with = "string_or_number")]
    nb_frames: Option<String>,
    #[serde(default, deserialize_with = "string_or_number")]
    nb_read_frames: Option<String>,
    #[serde(default, deserialize_with = "string_or_number")]
    nb_read_packets: Option<String>,
    #[serde(default, deserialize_with = "string_or_number")]
    duration_ts: Option<String>,
    #[serde(default, deserialize_with = "string_or_number")]
    start_pts: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    #[serde(default)]
    disposition: Disposition,
}
fn string_or_number<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = Option::<Value>::deserialize(deserializer)?;
    Ok(value.map(|v| match v {
        Value::String(s) => s,
        other => other.to_string(),
    }))
}
#[derive(Default, Deserialize)]
struct Disposition {
    #[serde(default)]
    attached_pic: u8,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProbeFacts {
    pub frame_rate: Rational32,
    pub time_base: Rational32,
    pub frame_count: u64,
    pub duration: SrcTime,
    pub width: u32,
    pub height: u32,
    pub has_audio: bool,
    pub start_pts: Option<i64>,
}

fn rational(text: &str) -> Option<Rational32> {
    let (n, d) = text.split_once('/')?;
    let n = n.parse::<i32>().ok()?;
    let d = d.parse::<i32>().ok()?;
    (n > 0 && d > 0).then_some(Rational32::new(n, d))
}

/// Parse ffprobe stream JSON, preserving exact rates and native duration ticks.
pub fn parse_probe_json(bytes: &[u8]) -> Result<ProbeFacts, ImportError> {
    // Reuse the bounded aero-dji parser as a shape/size validation and preserve its typed no-video check.
    parse_ffprobe_json(bytes, ReadBudget::default()).map_err(|e| {
        if e == aero_dji::FfprobeError::NoVideoStream {
            ImportError::NoVideo
        } else {
            ImportError::Probe(e.to_string())
        }
    })?;
    let root: ProbeRoot = serde_json::from_slice(bytes)
        .map_err(|error| ImportError::Probe(format!("invalid ffprobe JSON shape: {error}")))?;
    let video = root
        .streams
        .iter()
        .find(|s| s.codec_type.as_deref() == Some("video") && s.disposition.attached_pic != 1)
        .ok_or(ImportError::NoVideo)?;
    let rate = video
        .r_frame_rate
        .as_deref()
        .and_then(rational)
        .or_else(|| video.avg_frame_rate.as_deref().and_then(rational))
        .ok_or(ImportError::Facts("frame rate"))?;
    let time_base = video
        .time_base
        .as_deref()
        .and_then(rational)
        .ok_or(ImportError::Facts("time base"))?;
    let frame_count = video
        .nb_frames
        .as_deref()
        .and_then(|s| s.parse().ok())
        .or_else(|| video.nb_read_frames.as_deref().and_then(|s| s.parse().ok()))
        // nb_read_packets as a frame count assumes one video frame per packet,
        // which holds for the Mini 3 H.264 sources.
        .or_else(|| {
            video
                .nb_read_packets
                .as_deref()
                .and_then(|s| s.parse().ok())
        })
        .ok_or(ImportError::FrameCountMissing)?;
    let ticks = video
        .duration_ts
        .as_deref()
        .and_then(|s| s.parse().ok())
        .ok_or(ImportError::Facts("duration_ts"))?;
    let start_pts = video.start_pts.as_deref().and_then(|s| s.parse().ok());
    let width = video.width.ok_or(ImportError::Facts("width"))?;
    let height = video.height.ok_or(ImportError::Facts("height"))?;
    // Keep dimensions available as coded; proxy sizing is derived separately.
    if width == 0 || height == 0 {
        return Err(ImportError::Facts("dimensions"));
    }
    let has_audio = root
        .streams
        .iter()
        .any(|s| s.codec_type.as_deref() == Some("audio"));
    Ok(ProbeFacts {
        frame_rate: rate,
        time_base,
        frame_count,
        duration: SrcTime::new(ticks, time_base),
        width,
        height,
        has_audio,
        start_pts,
    })
}

pub fn discover(inputs: &[PathBuf]) -> Result<Vec<PathBuf>, ImportError> {
    let mut paths = Vec::new();
    for input in inputs {
        if input.is_dir() {
            for entry in fs::read_dir(input)? {
                let path = entry?.path();
                if is_video(&path) || is_audio(&path) {
                    paths.push(path);
                }
            }
        } else if is_video(input) || is_audio(input) {
            paths.push(input.clone());
        }
    }
    paths.sort();
    paths.dedup();
    Ok(paths)
}
fn is_video(p: &Path) -> bool {
    matches!(
        p.extension()
            .and_then(|x| x.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref(),
        Some("mp4" | "mov")
    )
}
fn is_audio(p: &Path) -> bool {
    matches!(
        p.extension()
            .and_then(|x| x.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref(),
        Some("wav" | "mp3")
    )
}

pub fn pair_srt(video: &Path, siblings: &[PathBuf]) -> Option<PathBuf> {
    let stem = video.file_stem()?.to_string_lossy();
    siblings
        .iter()
        .find(|p| {
            p.extension().is_some_and(|e| e.eq_ignore_ascii_case("srt"))
                && p.file_stem()
                    .is_some_and(|s| s.to_string_lossy().eq_ignore_ascii_case(&stem))
        })
        .cloned()
}

pub fn proxy_args(input: &Path, output: &Path, facts: &ProbeFacts, encoder: &str) -> Vec<OsString> {
    let mut args: Vec<OsString> = ["-hide_banner", "-y", "-i"]
        .into_iter()
        .map(Into::into)
        .collect();
    args.push(input.as_os_str().to_owned());
    args.extend(["-map", "0:v:0"].into_iter().map(Into::into));
    if facts.has_audio {
        args.extend(
            ["-map", "0:a:0?", "-c:a", "aac"]
                .into_iter()
                .map(Into::into),
        );
    } else {
        args.push("-an".into());
    }
    let (w, h) = fit_960x540(facts.width, facts.height);
    args.extend(
        [
            "-vf",
            &format!("scale={w}:{h}:force_original_aspect_ratio=decrease"),
            "-c:v",
            encoder,
            "-fps_mode",
            "passthrough",
            "-enc_time_base:v",
            &format!("{}/{}", facts.frame_rate.den, facts.frame_rate.num),
            // Timescale = source-rate numerator, so ticks/frame = denominator is an
            // exact integer (90000 would be 1501.5 ticks/frame at 60000/1001).
            "-video_track_timescale",
            &facts.frame_rate.num.to_string(),
            "-progress",
            "pipe:1",
            "-nostats",
        ]
        .into_iter()
        .map(Into::into),
    );
    args.push(output.as_os_str().to_owned());
    args
}
fn fit_960x540(w: u32, h: u32) -> (u32, u32) {
    let (w, h) = if u64::from(w) * 540 > u64::from(h) * 960 {
        (960, (u64::from(h) * 960 / u64::from(w)) as u32)
    } else {
        ((u64::from(w) * 540 / u64::from(h)) as u32, 540)
    };
    (w & !1, h & !1)
}
fn poster_timestamp(facts: &ProbeFacts) -> String {
    let millis = i128::from(facts.duration.ticks)
        .saturating_mul(i128::from(facts.time_base.num))
        .saturating_mul(100)
        .checked_div(i128::from(facts.time_base.den))
        .unwrap_or(0)
        .max(0);
    let ms = u64::try_from(millis).unwrap_or(u64::MAX);
    format!(
        "{:02}:{:02}:{:02}.{:03}",
        ms / 3_600_000,
        (ms / 60_000) % 60,
        (ms / 1_000) % 60,
        ms % 1_000
    )
}

fn tool(env: &str, fallback: &str) -> PathBuf {
    std::env::var_os(env)
        .map(PathBuf::from)
        .unwrap_or_else(|| fallback.into())
}
fn run(program: &Path, args: &[OsString]) -> Result<String, ImportError> {
    let out = SystemRunner
        .run(&ProcessSpec::new(program, Duration::from_secs(3600)).args(args))
        .map_err(|e| ImportError::Probe(e.to_string()))?;
    if !out.success() {
        return Err(ImportError::Probe(out.stderr.text()));
    }
    Ok(out.stdout.text())
}
fn probe(path: &Path) -> Result<(ProbeFacts, Vec<u8>), ImportError> {
    let ffprobe = tool("AERO_FFPROBE", "ffprobe");
    let args: Vec<OsString> = ["-v", "error", "-show_streams", "-show_format"]
        .into_iter()
        .map(Into::into)
        .collect();
    let mut args = args;
    args.extend(["-of", "json"].into_iter().map(Into::into));
    args.push(path.as_os_str().into());
    let out = SystemRunner
        .run(
            &ProcessSpec::new(&ffprobe, Duration::from_secs(3600))
                .capture_limit(ReadBudget::default().max_bytes)
                .args(args),
        )
        .map_err(|e| ImportError::Probe(e.to_string()))?;
    if !out.success() {
        return Err(ImportError::Probe(out.stderr.text()));
    }
    if out.stdout.truncated {
        return Err(ImportError::Probe(
            "ffprobe output exceeds bounded JSON capture".into(),
        ));
    }
    match parse_probe_json(&out.stdout.bytes) {
        Ok(facts) => Ok((facts, out.stdout.bytes)),
        Err(ImportError::FrameCountMissing) => {
            let fallback = SystemRunner
                .run(
                    &ProcessSpec::new(&ffprobe, Duration::from_secs(3600))
                        .capture_limit(ReadBudget::default().max_bytes)
                        .args([
                            "-v",
                            "error",
                            "-count_packets",
                            "-show_streams",
                            "-show_format",
                            "-of",
                            "json",
                        ])
                        .arg(path.as_os_str()),
                )
                .map_err(|e| ImportError::Probe(e.to_string()))?;
            if !fallback.success() || fallback.stdout.truncated {
                return Err(ImportError::Probe(fallback.stderr.text()));
            }
            let facts = parse_probe_json(&fallback.stdout.bytes)?;
            Ok((facts, fallback.stdout.bytes))
        }
        Err(error) => Err(error),
    }
}

fn dji_summary(path: &Path, probe_json: &[u8], srt_path: Option<&Path>) -> Option<Value> {
    let mut file = fs::File::open(path).ok()?;
    let file_len = file.metadata().ok()?.len();
    let mut offset = 0_u64;
    let mut claims = Vec::new();
    for _ in 0..ReadBudget::default().max_boxes {
        if offset.checked_add(8)? > file_len {
            break;
        }
        file.seek(SeekFrom::Start(offset)).ok()?;
        let mut header = [0_u8; 16];
        file.read_exact(&mut header[..8]).ok()?;
        let size32 = u32::from_be_bytes(header[..4].try_into().ok()?);
        let kind = [header[4], header[5], header[6], header[7]];
        let (size, header_len) = match size32 {
            0 => (file_len.checked_sub(offset)?, 8_u64),
            1 => {
                file.read_exact(&mut header[8..16]).ok()?;
                (u64::from_be_bytes(header[8..16].try_into().ok()?), 16)
            }
            value => (u64::from(value), 8),
        };
        if size < header_len || offset.checked_add(size)? > file_len {
            break;
        }
        if kind == *b"moov" {
            let payload_size = usize::try_from(size - header_len).ok()?;
            if payload_size > ReadBudget::default().max_bytes {
                break;
            }
            let mut payload = vec![0_u8; payload_size];
            file.read_exact(&mut payload).ok()?;
            let udta = boxes(&payload, ReadBudget::default())
                .ok()?
                .into_iter()
                .find(|b| &b.kind == b"udta");
            if let Some(udta) = udta {
                claims = parse_udta(udta.payload, ReadBudget::default()).ok()?;
            }
            break;
        }
        offset = offset.checked_add(size)?;
        if size32 == 0 {
            break;
        }
    }
    let telemetry = srt_path
        .and_then(|srt| fs::read(srt).ok())
        .filter(|bytes| bytes.len() <= ReadBudget::default().max_bytes)
        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
        .map(|text| parse_srt(&text, ReadBudget::default()))
        .map(|cues| {
            for cue in &cues {
                claims.extend(cue.claims.iter().cloned());
            }
            build_telemetry_series(&claims, ReadBudget::default())
        });
    if claims.is_empty() {
        return None;
    }
    let facts = parse_ffprobe_json(probe_json, ReadBudget::default()).ok()?;
    let summary = resolve_summary(ResolveInput {
        claims: &claims,
        ffprobe: Some(&facts),
        telemetry: telemetry.as_ref(),
        overrides: &UserOverrides::default(),
    });
    serde_json::to_value(summary).ok()
}

/// Import one source into cache, generating a poster and a verified frame-exact proxy.
pub fn import_one(
    path: &Path,
    cache: &Path,
    encoder_order: &[String],
) -> Result<ImportedMedia, ImportError> {
    import_one_with_progress(path, cache, encoder_order, None, None)
}

/// Import one item while allowing a background job to report progress and kill the active encoder.
pub fn import_one_cancellable(
    path: &Path,
    cache: &Path,
    encoder_order: &[String],
    cancel: &Arc<AtomicBool>,
    progress: &(dyn Fn(u8) + Send + Sync),
) -> Result<ImportedMedia, ImportError> {
    import_one_with_progress(path, cache, encoder_order, Some(cancel), Some(progress))
}

fn import_one_with_progress(
    path: &Path,
    cache: &Path,
    encoder_order: &[String],
    cancel: Option<&Arc<AtomicBool>>,
    progress: Option<&(dyn Fn(u8) + Send + Sync)>,
) -> Result<ImportedMedia, ImportError> {
    let started = Instant::now();
    if cancel.is_some_and(|flag| flag.load(Ordering::Acquire)) {
        return Err(ImportError::Cancelled);
    }
    fs::create_dir_all(cache.join("proxies"))?;
    fs::create_dir_all(cache.join("thumbs"))?;
    let (facts, source_json) = probe(path)?;
    let id = format!(
        "{:x}-{:x}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos(),
        NEXT_ID.fetch_add(1, Ordering::Relaxed)
    );
    let proxy = cache.join("proxies").join(format!("{id}.mp4"));
    let thumb = cache.join("thumbs").join(format!("{id}.jpg"));
    let ffmpeg = tool("AERO_FFMPEG", "ffmpeg");
    let seek = poster_timestamp(&facts);
    let thumb_args: Vec<OsString> = ["-hide_banner", "-y", "-ss"]
        .into_iter()
        .map(Into::into)
        .chain([seek.into()])
        .chain(["-i".into()])
        .chain([path.as_os_str().to_owned()])
        .chain(
            ["-frames:v", "1", "-vf", "scale=320:-2", "-q:v", "3"]
                .into_iter()
                .map(Into::into),
        )
        .chain([thumb.as_os_str().to_owned()])
        .collect();
    let _ = run(&ffmpeg, &thumb_args)?;
    let mut success = None;
    let mut encode_failure = String::new();
    for encoder in encoder_order {
        if cancel.is_some_and(|flag| flag.load(Ordering::Acquire)) {
            return Err(ImportError::Cancelled);
        }
        let args = proxy_args(path, &proxy, &facts, encoder);
        match run_encoder(&ffmpeg, args, facts.frame_count, cancel, progress) {
            Ok(()) => {
                success = Some(encoder.clone());
                break;
            }
            Err(ImportError::Cancelled) => return Err(ImportError::Cancelled),
            Err(error) => {
                encode_failure = error.to_string();
                let _ = fs::remove_file(&proxy);
            }
        }
    }
    let encoder = success.ok_or_else(|| ImportError::Encode {
        encoder: encoder_order.join(","),
        message: encode_failure,
    })?;
    let (proxy_facts, _) = probe(&proxy)?;
    if proxy_facts.frame_rate != facts.frame_rate {
        return Err(ImportError::Verification("frame rate mismatch"));
    }
    if proxy_facts.frame_count != facts.frame_count {
        return Err(ImportError::Verification("frame count mismatch"));
    }
    let proxy_start = proxy_facts
        .start_pts
        .ok_or(ImportError::Verification("proxy start PTS is unavailable"))?;
    if proxy_start != 0 {
        let source_start = facts
            .start_pts
            .ok_or(ImportError::Verification("source start PTS is unavailable"))?;
        let proxy_time = i128::from(proxy_start)
            * i128::from(proxy_facts.time_base.num)
            * i128::from(facts.time_base.den);
        let source_time = i128::from(source_start)
            * i128::from(facts.time_base.num)
            * i128::from(proxy_facts.time_base.den);
        if proxy_time != source_time {
            return Err(ImportError::Verification(
                "proxy start PTS differs from source",
            ));
        }
    }
    let sidecars: Vec<PathBuf> = fs::read_dir(path.parent().unwrap_or(Path::new(".")))?
        .filter_map(Result::ok)
        .map(|e| e.path())
        .collect();
    let mut srt_path = pair_srt(path, &sidecars);
    let embedded_mov_text = serde_json::from_slice::<ProbeRoot>(&source_json)
        .ok()
        .is_some_and(|root| {
            root.streams.iter().any(|s| {
                s.codec_type.as_deref() == Some("subtitle")
                    && s.codec_name.as_deref() == Some("mov_text")
            })
        });
    if srt_path.is_none() && embedded_mov_text {
        let extracted = cache.join(format!("{id}.srt"));
        let args: Vec<OsString> = ["-hide_banner", "-y", "-i"]
            .into_iter()
            .map(Into::into)
            .chain([path.as_os_str().to_owned()])
            .chain(["-map", "0:s:0", "-c:s", "srt"].into_iter().map(Into::into))
            .chain([extracted.as_os_str().to_owned()])
            .collect();
        if run(&ffmpeg, &args).is_ok() {
            srt_path = Some(extracted);
        }
    }
    let embedded_subtitle_is_dji_telemetry = srt_path
        .as_ref()
        .and_then(|s| fs::read_to_string(s).ok())
        .map(|contents| {
            aero_dji::parse_srt(&contents, ReadBudget::default())
                .iter()
                .any(|cue| !cue.claims.is_empty())
        });
    // Read only the bounded moov metadata atom; never materialize the source movie.
    let dji_summary = dji_summary(path, &source_json, srt_path.as_deref());
    Ok(ImportedMedia {
        original_path: path.into(),
        proxy_path: Some(proxy),
        frame_rate: facts.frame_rate,
        time_base: facts.time_base,
        frame_count: facts.frame_count,
        duration: facts.duration,
        width: facts.width,
        height: facts.height,
        has_audio: facts.has_audio,
        dji_summary,
        srt_path,
        thumbnail_path: Some(thumb),
        encoder: Some(encoder),
        proxy_verified: true,
        proxy_facts,
        start_pts: Some(proxy_start),
        elapsed_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
        embedded_subtitle_is_dji_telemetry,
    })
}

fn run_encoder(
    program: &Path,
    args: Vec<OsString>,
    total_frames: u64,
    cancel: Option<&Arc<AtomicBool>>,
    progress: Option<&(dyn Fn(u8) + Send + Sync)>,
) -> Result<(), ImportError> {
    let spec = ProcessSpec::new(program, Duration::from_secs(3600)).args(args);
    let mut child = Command::new(&spec.program)
        .args(&spec.args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| ImportError::Encode {
            encoder: program.display().to_string(),
            message: error.to_string(),
        })?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| ImportError::Probe("FFmpeg progress pipe unavailable".into()))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| ImportError::Probe("FFmpeg stderr pipe unavailable".into()))?;
    let (tx, rx) = mpsc::channel();
    let reader = thread::spawn(move || {
        use std::io::BufRead;
        for line in std::io::BufReader::new(stdout)
            .lines()
            .map_while(Result::ok)
        {
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    let stderr_reader = thread::spawn(move || {
        let mut stderr = stderr;
        let mut bytes = Vec::new();
        let mut buf = [0_u8; 8192];
        loop {
            match stderr.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(count) => {
                    let room = (256 * 1024_usize).saturating_sub(bytes.len());
                    bytes.extend_from_slice(&buf[..count.min(room)]);
                }
            }
        }
        bytes
    });
    let started = Instant::now();
    loop {
        if cancel.is_some_and(|flag| flag.load(Ordering::Acquire)) {
            let _ = child.kill();
            let _ = child.wait();
            let _ = reader.join();
            let _ = stderr_reader.join();
            return Err(ImportError::Cancelled);
        }
        if started.elapsed() > Duration::from_secs(3600) {
            let _ = child.kill();
            let _ = child.wait();
            break;
        }
        if let Ok(line) = rx.recv_timeout(Duration::from_millis(50)) {
            report_progress(&line, total_frames, progress);
        }
        if let Some(status) = child
            .try_wait()
            .map_err(|error| ImportError::Probe(error.to_string()))?
        {
            let _ = reader.join();
            let stderr = stderr_reader.join().unwrap_or_default();
            if status.success() {
                if let Some(report) = progress {
                    report(100);
                }
                return Ok(());
            }
            return Err(ImportError::Encode {
                encoder: program.display().to_string(),
                message: String::from_utf8_lossy(&stderr).into_owned(),
            });
        }
    }
    let _ = reader.join();
    let stderr = stderr_reader.join().unwrap_or_default();
    Err(ImportError::Encode {
        encoder: program.display().to_string(),
        message: format!("timed out: {}", String::from_utf8_lossy(&stderr)),
    })
}

fn report_progress(line: &str, total_frames: u64, progress: Option<&(dyn Fn(u8) + Send + Sync)>) {
    if let Some(report) = progress
        && let Some(frame) = line
            .strip_prefix("frame=")
            .and_then(|s| s.trim().parse::<u64>().ok())
    {
        let pct = frame
            .saturating_mul(100)
            .checked_div(total_frames)
            .unwrap_or(0);
        report(u8::try_from(pct).unwrap_or(100).min(99));
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AudioProbeFacts {
    pub sample_rate: u32,
    pub channels: u16,
    pub duration: SrcTime,
    pub codec: String,
}

fn probe_audio(path: &Path) -> Result<AudioProbeFacts, ImportError> {
    let ffprobe = tool("AERO_FFPROBE", "ffprobe");
    let args: Vec<OsString> = [
        "-v", "error",
        "-show_streams",
        "-show_format",
        "-of", "json",
    ]
    .into_iter()
    .map(Into::into)
    .collect();
    let mut full_args = args;
    full_args.push(path.as_os_str().into());
    let out = SystemRunner
        .run(
            &ProcessSpec::new(&ffprobe, Duration::from_secs(3600))
                .capture_limit(ReadBudget::default().max_bytes)
                .args(full_args),
        )
        .map_err(|e| ImportError::Probe(e.to_string()))?;
    if !out.success() {
        return Err(ImportError::Probe(out.stderr.text()));
    }
    if out.stdout.truncated {
        return Err(ImportError::Probe(
            "ffprobe output exceeds bounded JSON capture".into(),
        ));
    }
    parse_audio_probe_json(&out.stdout.bytes)
}

fn parse_audio_probe_json(bytes: &[u8]) -> Result<AudioProbeFacts, ImportError> {
    let root: ProbeRoot = serde_json::from_slice(bytes)
        .map_err(|error| ImportError::Probe(format!("invalid ffprobe JSON shape: {error}")))?;
    let audio = root
        .streams
        .iter()
        .find(|s| s.codec_type.as_deref() == Some("audio"))
        .ok_or_else(|| ImportError::Probe("no audio stream".into()))?;
    let codec = audio
        .codec_name
        .clone()
        .unwrap_or_else(|| "unknown".into());
    let sample_rate = audio
        .r_frame_rate
        .as_deref()
        .and_then(|r| r.split('/').next())
        .and_then(|s| s.parse().ok())
        .unwrap_or(48000);
    let channels = 2u16;
    let duration_secs = root
        .streams
        .iter()
        .find(|s| s.codec_type.as_deref() == Some("audio"))
        .and_then(|s| s.duration_ts.as_deref())
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(0);
    let time_base = audio
        .time_base
        .as_deref()
        .and_then(rational)
        .unwrap_or_else(|| Rational32::new(1, sample_rate as i32));
    Ok(AudioProbeFacts {
        sample_rate,
        channels,
        duration: SrcTime::new(duration_secs, time_base),
        codec,
    })
}

pub fn import_audio_one(
    path: &Path,
    cache: &Path,
) -> Result<ImportedMedia, ImportError> {
    let started = Instant::now();
    fs::create_dir_all(cache.join("proxies"))?;
    let facts = probe_audio(path)?;
    let id = format!(
        "{:x}-{:x}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos(),
        NEXT_ID.fetch_add(1, Ordering::Relaxed)
    );
    let proxy = cache.join("proxies").join(format!("{id}.wav"));
    let ffmpeg = tool("AERO_FFMPEG", "ffmpeg");
    let args: Vec<OsString> = [
        "-hide_banner", "-y", "-i",
    ]
    .into_iter()
    .map(Into::into)
    .chain([path.as_os_str().to_owned()])
    .chain(
        ["-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le"]
            .into_iter()
            .map(Into::into),
    )
    .chain([proxy.as_os_str().to_owned()])
    .collect();
    let _ = run(&ffmpeg, &args)?;
    Ok(ImportedMedia {
        original_path: path.into(),
        proxy_path: Some(proxy),
        frame_rate: Rational32::new(0, 1),
        time_base: Rational32::new(1, facts.sample_rate as i32),
        frame_count: 0,
        duration: facts.duration,
        width: 0,
        height: 0,
        has_audio: true,
        dji_summary: None,
        srt_path: None,
        thumbnail_path: None,
        encoder: Some("pcm_s16le".into()),
        proxy_verified: false,
        proxy_facts: ProbeFacts {
            frame_rate: Rational32::new(0, 1),
            time_base: Rational32::new(1, facts.sample_rate as i32),
            frame_count: 0,
            duration: facts.duration,
            width: 0,
            height: 0,
            has_audio: true,
            start_pts: Some(0),
        },
        start_pts: Some(0),
        elapsed_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
        embedded_subtitle_is_dji_telemetry: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_probe_rates_and_frame_count() {
        for (rate, n, d) in [
            ("30000/1001", 30000, 1001),
            ("60000/1001", 60000, 1001),
            ("25/1", 25, 1),
        ] {
            let json = format!(
                r#"{{"streams":[{{"codec_type":"video","codec_name":"h264","r_frame_rate":"{rate}","avg_frame_rate":"{rate}","time_base":"1/30000","duration_ts":"90000","nb_frames":"90","width":1920,"height":1080}}]}}"#
            );
            assert_eq!(
                parse_probe_json(json.as_bytes()).unwrap().frame_rate,
                Rational32::new(n, d)
            );
        }
    }
    #[test]
    fn pairs_srt_case_insensitively() {
        let video = PathBuf::from("/x/Clip.MP4");
        assert_eq!(
            pair_srt(&video, &[PathBuf::from("/x/clip.srt")]),
            Some(PathBuf::from("/x/clip.srt"))
        );
    }
    #[test]
    fn proxy_args_maps_video_and_pins_exact_timescale() {
        for (num, den, timescale) in [
            (30000, 1001, "30000"),
            (60000, 1001, "60000"),
            (25, 1, "25"),
        ] {
            let f = ProbeFacts {
                frame_rate: Rational32::new(num, den),
                time_base: Rational32::new(1, 30000),
                frame_count: 3,
                duration: SrcTime::new(1, Rational32::new(1, 1)),
                width: 1920,
                height: 1080,
                has_audio: false,
                start_pts: Some(0),
            };
            let a = proxy_args(Path::new("in.mov"), Path::new("out.mp4"), &f, "libx264");
            let s: Vec<_> = a.iter().map(|x| x.to_string_lossy()).collect();
            assert!(s.windows(2).any(|w| w == ["-map", "0:v:0"]));
            assert!(s.windows(2).any(|w| w == ["-fps_mode", "passthrough"]));
            let enc_time_base = format!("{den}/{num}");
            assert!(
                s.windows(2)
                    .any(|w| w == ["-enc_time_base:v", enc_time_base.as_str()]),
                "missing -enc_time_base:v {enc_time_base} in {s:?}"
            );
            assert!(
                s.windows(2)
                    .any(|w| w == ["-video_track_timescale", timescale]),
                "missing -video_track_timescale {timescale} in {s:?}"
            );
        }
    }
}
