//! Deterministic, low-cost proxy analysis. Image scores use integer units;
//! frame/time mapping remains exact rational arithmetic throughout.
pub mod finished;
pub mod follow;
pub mod motion;
pub mod sheet;
pub mod shots;

use aero_dji::{Claim, Field, Rational, ReadBudget, SrtCue, Value, parse_srt};
use aero_media::runner::background_command;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Read,
    path::Path,
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::Duration,
};

use motion::{Pair, Track, Tracker, summarize};
use shots::{Shot, ShotKind, find_shots, kind_of, qualities};

pub const REPORT_VERSION: u32 = 8;
const WIDTH: usize = motion::WIDTH / 2;
const HEIGHT: usize = motion::HEIGHT / 2;
const PIXELS: usize = WIDTH * HEIGHT;
/// The motion tracker sees every frame; every third one becomes a sample.
const FRAMES_PER_SAMPLE: usize = 3;
/// The tracker compares frames this many steps (about half a second) apart.
const BASELINE: usize = 3;
/// A fast flight moves too far in half a second to be followed. So every frame
/// of the tracker comes with a second one about this many milliseconds later.
const NEAR_MS: u64 = 34;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FrameRate {
    pub num: u32,
    pub den: u32,
}
impl FrameRate {
    pub fn new(num: u32, den: u32) -> Option<Self> {
        (num > 0 && den > 0).then_some(Self { num, den })
    }
    pub fn frame_at_ms(self, ms: u64) -> u64 {
        (u128::from(ms) * u128::from(self.num) / (1000 * u128::from(self.den))) as u64
    }
    /// Source frames between two frames given to the motion tracker (about 6/s).
    pub fn motion_step(self) -> u64 {
        u64::from(self.num).div_ceil(6 * u64::from(self.den))
    }
    /// Source frames between a frame of the tracker and its near neighbour.
    fn near_step(self) -> u64 {
        ((NEAR_MS * u64::from(self.num)) / (1000 * u64::from(self.den)))
            .clamp(1, self.motion_step().max(2) - 1)
    }
    /// Source frames between two samples (about 2/s).
    pub fn sample_step(self) -> u64 {
        self.motion_step() * FRAMES_PER_SAMPLE as u64
    }
    pub fn frames_for_seconds(self, seconds: u32) -> u64 {
        u64::from(seconds) * u64::from(self.num) / u64::from(self.den)
    }
}

/// Map an exact source timestamp to the frame at or before it.
pub fn telemetry_frame_index(ticks: i64, timescale: u32, rate: FrameRate) -> Option<u64> {
    if ticks < 0 || timescale == 0 {
        return None;
    }
    let numerator = u128::try_from(ticks)
        .ok()?
        .checked_mul(u128::from(rate.num))?;
    let denominator = u128::from(timescale).checked_mul(u128::from(rate.den))?;
    u64::try_from(numerator / denominator).ok()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TelemetryFeatures {
    pub time_ms: u64,
    pub altitude_m: Option<ExactValue>,
    pub altitude_change_m: Option<ExactValue>,
    pub horizontal_speed_mps: Option<ExactValue>,
    pub iso: Option<ExactValue>,
    pub shutter_seconds: Option<ExactValue>,
    pub ev: Option<ExactValue>,
    pub gimbal_pitch_deg: Option<ExactValue>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExactValue {
    pub numerator: i64,
    pub denominator: u64,
}
impl From<Rational> for ExactValue {
    fn from(r: Rational) -> Self {
        Self {
            numerator: r.numerator,
            denominator: r.denominator,
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SampleMetrics {
    pub frame_index: u64,
    pub mean_luma: u8,
    /// Parts per thousand of pixels at luma <= 8 or >= 247.
    pub clipped_per_mille: u16,
    /// Integer Laplacian variance, scaled in luma².
    pub sharpness: u32,
    /// Mean absolute difference from prior sampled image, in luma units.
    pub motion: u8,
    /// Positive for red and yellow light, negative for blue; 0 is gray.
    #[serde(default)]
    pub warmth: i16,
    /// Positive for green, negative for purple; 0 is gray.
    #[serde(default)]
    pub green: i16,
    /// Camera motion around this moment, measured from the picture.
    pub track: Track,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub telemetry: Option<TelemetryFeatures>,
}
impl SampleMetrics {
    /// Taking off or landing: telemetry says less than half a metre from the
    /// take-off height. DJI `rel_alt` is in metres.
    pub fn near_ground(&self) -> bool {
        self.telemetry
            .as_ref()
            .and_then(|t| t.altitude_m)
            .is_some_and(|a| milli(a).abs() < 500)
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Candidate {
    pub source_in_frame: u64,
    pub source_out_frame: u64,
    pub score: u16,
    pub reasons: Vec<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AnalysisReport {
    pub version: u32,
    pub frame_rate: FrameRate,
    pub frame_count: u64,
    pub samples: Vec<SampleMetrics>,
    /// The whole recording divided into shots, in source order.
    #[serde(default)]
    pub shots: Vec<Shot>,
    pub candidates: Vec<Candidate>,
}

/// How analysis launches FFmpeg: an explicit program (resolved by the caller,
/// never by mutating `PATH`) and an optional flag that kills and reaps the
/// running child. [`Ffmpeg::path`] keeps the original CLI behaviour.
#[derive(Clone, Copy, Debug)]
pub struct Ffmpeg<'a> {
    pub program: &'a Path,
    pub cancel: Option<&'a AtomicBool>,
}
impl Ffmpeg<'_> {
    /// `ffmpeg` from `PATH`, uncancellable: the original CLI behaviour.
    pub fn path() -> Ffmpeg<'static> {
        Ffmpeg {
            program: Path::new("ffmpeg"),
            cancel: None,
        }
    }
    fn cancelled(&self) -> bool {
        self.cancel.is_some_and(|c| c.load(Ordering::Acquire))
    }
}
pub const CANCELLED: &str = "analysis cancelled";

/// Read fixed-size frames from the child as they arrive, so a long recording
/// never sits in memory. The child is killed and reaped once `cancel` is set.
fn stream_frames(
    command: &mut Command,
    ffmpeg: Ffmpeg,
    frame_bytes: usize,
    mut on_frame: impl FnMut(&[u8]),
) -> Result<(), String> {
    if ffmpeg.cancelled() {
        return Err(CANCELLED.into());
    }
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("launch ffmpeg: {e}"))?;
    let (Some(mut stdout), Some(mut stderr)) = (child.stdout.take(), child.stderr.take()) else {
        return Err("ffmpeg pipes are missing".into());
    };
    let (send, frames) = mpsc::sync_channel::<Result<Vec<u8>, String>>(16);
    let reader = thread::spawn(move || {
        loop {
            let mut frame = vec![0u8; frame_bytes];
            let mut filled = 0;
            while filled < frame_bytes {
                match stdout.read(&mut frame[filled..]) {
                    Ok(0) => break,
                    Ok(n) => filled += n,
                    Err(e) => {
                        let _ = send.send(Err(format!("read ffmpeg output: {e}")));
                        return;
                    }
                }
            }
            if filled == 0 {
                return;
            }
            let whole = filled == frame_bytes;
            let message = if whole {
                Ok(frame)
            } else {
                Err("ffmpeg returned a partial frame".into())
            };
            if send.send(message).is_err() || !whole {
                return;
            }
        }
    });
    let messages = thread::spawn(move || {
        let mut text = Vec::new();
        let _ = stderr.read_to_end(&mut text);
        text
    });
    let mut problem = None;
    loop {
        if ffmpeg.cancelled() {
            problem = Some(CANCELLED.to_string());
            break;
        }
        match frames.recv_timeout(Duration::from_millis(20)) {
            Ok(Ok(frame)) => on_frame(&frame),
            Ok(Err(e)) => {
                problem = Some(e);
                break;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    drop(frames);
    if problem.is_some() {
        let _ = child.kill();
    }
    let status = child.wait().map_err(|e| format!("wait for ffmpeg: {e}"))?;
    let _ = reader.join();
    let messages = messages.join().unwrap_or_default();
    match problem {
        Some(e) if e == CANCELLED => Err(e),
        _ if !status.success() => Err(format!(
            "ffmpeg failed: {}",
            String::from_utf8_lossy(&messages)
        )),
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// Everything measured from the picture: samples and one fingerprint for each.
#[derive(Default)]
struct Measured {
    samples: Vec<SampleMetrics>,
    fingerprints: Vec<String>,
}

/// Turns the frames of one recording into samples.
struct Meter {
    tracker: Tracker,
    /// Compares a frame with its near neighbour.
    near: Tracker,
    step: u64,
    seen: usize,
    /// Frames waiting for the tracker, which works on several at once.
    waiting: Vec<Vec<u8>>,
    couples: Vec<(Vec<u8>, Vec<u8>)>,
    pairs: Vec<Option<Pair>>,
    /// Motion at every frame of the tracker, seen over a very short time.
    quick: Vec<Pair>,
    previous: Option<Vec<u8>>,
    measured: Measured,
}

impl Meter {
    fn new(rate: FrameRate) -> Self {
        let step = rate.motion_step();
        // Exact baseline length in microseconds; the tracker only scales by it.
        let micros = u128::from(step) * BASELINE as u128 * 1_000_000 * u128::from(rate.den)
            / u128::from(rate.num);
        let near =
            u128::from(rate.near_step()) * 1_000_000 * u128::from(rate.den) / u128::from(rate.num);
        Self {
            tracker: Tracker::new(BASELINE, Duration::from_micros(micros as u64).as_secs_f32()),
            near: Tracker::new(1, Duration::from_micros(near as u64).as_secs_f32()),
            step,
            seen: 0,
            waiting: Vec::new(),
            couples: Vec::new(),
            pairs: Vec::new(),
            quick: Vec::new(),
            previous: None,
            measured: Measured::default(),
        }
    }

    /// Next gray frame of `motion::WIDTH` x `motion::HEIGHT`.
    fn push(&mut self, frame: &[u8], (warmth, green): (i16, i16)) {
        if self.waiting.len() == 64 {
            self.track();
        }
        self.waiting.push(frame.to_vec());
        if self.seen.is_multiple_of(FRAMES_PER_SAMPLE) {
            let small = halve(frame);
            self.measured.fingerprints.push(fingerprint(&small));
            self.measured.samples.push(SampleMetrics {
                warmth,
                green,
                ..measure(
                    &small,
                    self.previous.as_deref(),
                    self.seen as u64 * self.step,
                )
            });
            self.previous = Some(small);
        }
        self.seen += 1;
    }

    /// The near neighbour of the frame that was pushed last.
    fn push_near(&mut self, frame: &[u8]) {
        if let Some(first) = self.waiting.last() {
            self.couples.push((first.clone(), frame.to_vec()));
        }
    }

    fn track(&mut self) {
        let frames = std::mem::take(&mut self.waiting);
        self.pairs.extend(self.tracker.push(&frames));
        let couples = std::mem::take(&mut self.couples);
        self.quick.extend(self.near.across(&couples));
    }

    fn finish(mut self) -> Measured {
        self.track();
        for (i, sample) in self.measured.samples.iter_mut().enumerate() {
            // A pair ending at `p` describes the moment `p - 1.5`; take one
            // second of pairs around the sample.
            let centre = i * FRAMES_PER_SAMPLE;
            let from = centre.saturating_sub(1).max(BASELINE);
            let to = (centre + 5).min(self.pairs.len());
            let near: Vec<Pair> = self
                .pairs
                .get(from.min(to)..to)
                .unwrap_or_default()
                .iter()
                .filter_map(|p| *p)
                .collect();
            let near = if near.is_empty() {
                // The very end of the recording: use the last measurements.
                self.pairs.iter().rev().filter_map(|p| *p).take(3).collect()
            } else {
                near
            };
            sample.track = summarize(&near);
            // Lost or jumping about: perhaps it only flies fast.
            let (from, to) = (centre.saturating_sub(3), (centre + 4).min(self.quick.len()));
            let quick = summarize(self.quick.get(from.min(to)..to).unwrap_or_default());
            if !shots::is_steady(sample.track) && shots::is_fast_flight(quick) {
                sample.track = quick;
            }
        }
        self.measured
    }
}

/// Average 2 x 2 pixels.
fn halve(frame: &[u8]) -> Vec<u8> {
    (0..PIXELS)
        .map(|i| {
            let (x, y) = (i % WIDTH * 2, i / WIDTH * 2);
            let at = |x: usize, y: usize| u16::from(frame[y * motion::WIDTH + x]);
            ((at(x, y) + at(x + 1, y) + at(x, y + 1) + at(x + 1, y + 1) + 2) / 4) as u8
        })
        .collect()
}

/// Mean brightness of 16 x 9 cells as hex digits.
fn fingerprint(p: &[u8]) -> String {
    use std::fmt::Write;
    let (w, h) = (WIDTH / 16, HEIGHT / 9);
    let mut text = String::with_capacity(16 * 9 * 2);
    for cell in 0..16 * 9 {
        let (x0, y0) = (cell % 16 * w, cell / 16 * h);
        let sum: usize = (y0..y0 + h)
            .flat_map(|y| &p[y * WIDTH + x0..y * WIDTH + x0 + w])
            .map(|v| usize::from(*v))
            .sum();
        let _ = write!(text, "{:02x}", sum / (w * h));
    }
    text
}

fn measure(p: &[u8], previous: Option<&[u8]>, frame_index: u64) -> SampleMetrics {
    let sum: u64 = p.iter().map(|&v| u64::from(v)).sum();
    let clipped = p.iter().filter(|&&v| v <= 8 || v >= 247).count();
    let mut lap_sum = 0i64;
    let mut lap_sq = 0u128;
    let mut n = 0u64;
    for y in 1..HEIGHT - 1 {
        for x in 1..WIDTH - 1 {
            let i = y * WIDTH + x;
            let l = 4 * i64::from(p[i])
                - i64::from(p[i - 1])
                - i64::from(p[i + 1])
                - i64::from(p[i - WIDTH])
                - i64::from(p[i + WIDTH]);
            lap_sum += l;
            lap_sq += (l * l) as u128;
            n += 1;
        }
    }
    let mean_lap = lap_sum / n as i64;
    let sharpness = (lap_sq / u128::from(n))
        .saturating_sub((mean_lap * mean_lap) as u128)
        .min(u128::from(u32::MAX)) as u32;
    let motion = previous.map_or(0, |q| {
        (p.iter()
            .zip(q)
            .map(|(&a, &b)| u64::from(a.abs_diff(b)))
            .sum::<u64>()
            / PIXELS as u64) as u8
    });
    SampleMetrics {
        frame_index,
        mean_luma: (sum / PIXELS as u64) as u8,
        clipped_per_mille: (clipped * 1000 / PIXELS) as u16,
        sharpness,
        motion,
        warmth: 0,
        green: 0,
        track: Track::Flat,
        telemetry: None,
    }
}

/// Rows of the measured frame that hold colour, blue on the left half and red
/// on the right one.
const COLOR_ROWS: usize = 4;

/// How warm and how green the picture is.
fn tint(color: &[u8]) -> (i16, i16) {
    let half = motion::WIDTH / 2;
    let (mut blue, mut red) = (0i64, 0i64);
    for row in color.chunks(motion::WIDTH) {
        let total = |part: &[u8]| part.iter().map(|v| i64::from(*v) - 128).sum::<i64>();
        blue += total(&row[..half]);
        red += total(&row[half..]);
    }
    let mean = |sum: i64| i16::try_from(sum / (half * COLOR_ROWS) as i64).unwrap_or(0);
    (mean(red - blue), mean(-red - blue))
}

/// Decode evenly spaced frames, selected by source frame number, and measure
/// them.
fn measure_proxy(proxy: &Path, rate: FrameRate, ffmpeg: Ffmpeg) -> Result<Measured, String> {
    // The picture in gray, with a few rows of its two colour planes below. The
    // format before the split is needed: FFmpeg would hand both sides a gray
    // picture otherwise.
    let filter = format!(
        "select=not(mod(n\\,{step}))+not(mod(n-{near}\\,{step})),scale={w}:{h}:flags=area,format=yuv444p,split[a][b];\
         [a]format=gray[gray];\
         [b]extractplanes=u+v[u][v];[u]scale={half}:{COLOR_ROWS}:flags=area[u];\
         [v]scale={half}:{COLOR_ROWS}:flags=area[v];[u][v]hstack[color];[gray][color]vstack",
        step = rate.motion_step(),
        near = rate.near_step(),
        w = motion::WIDTH,
        h = motion::HEIGHT,
        half = motion::WIDTH / 2,
    );
    let mut meter = Meter::new(rate);
    let mut second = false;
    stream_frames(
        background_command(ffmpeg.program)
            .args([
                "-v",
                "error",
                "-nostdin",
                "-protocol_whitelist",
                "file",
                "-i",
            ])
            .arg(proxy)
            .args(["-map", "0:v:0", "-vf", &filter])
            .args(["-fps_mode", "passthrough", "-f", "rawvideo"])
            .args(["-pix_fmt", "gray", "-"]),
        ffmpeg,
        motion::PIXELS + COLOR_ROWS * motion::WIDTH,
        |frame| {
            let (gray, color) = frame.split_at(motion::PIXELS);
            if second {
                meter.push_near(gray);
            } else {
                meter.push(gray, tint(color));
            }
            // A recording of a few frames a second has no near neighbours.
            second = !second && rate.motion_step() > 1;
        },
    )?;
    Ok(meter.finish())
}

fn rational_claim(claims: &[Claim], field: Field) -> Option<ExactValue> {
    claims.iter().find_map(|c| {
        if c.field == field {
            if let Value::Number { value, .. } = c.value {
                Some(value.into())
            } else {
                None
            }
        } else {
            None
        }
    })
}
fn telemetry_at(cues: &[SrtCue], time_ms: u64) -> Option<TelemetryFeatures> {
    let cue = cues
        .iter()
        .min_by_key(|c| (c.start.ticks.max(0) as u64).abs_diff(time_ms))?;
    // DJI's SRT fields are associated with cue start; exact mapping is done by frame_at_ms.
    let altitude = rational_claim(&cue.claims, Field::RelativeAltitude)
        .or_else(|| rational_claim(&cue.claims, Field::AbsoluteAltitude));
    let out = TelemetryFeatures {
        time_ms,
        altitude_m: altitude,
        altitude_change_m: None,
        horizontal_speed_mps: rational_claim(&cue.claims, Field::HorizontalSpeed),
        iso: rational_claim(&cue.claims, Field::Iso),
        shutter_seconds: rational_claim(&cue.claims, Field::Shutter),
        ev: rational_claim(&cue.claims, Field::Ev),
        gimbal_pitch_deg: rational_claim(&cue.claims, Field::GimbalPitch),
    };
    Some(out)
}
pub fn attach_telemetry(samples: &mut [SampleMetrics], cues: &[SrtCue], rate: FrameRate) {
    let mut prior: Option<ExactValue> = None;
    for s in samples {
        let ms =
            (u128::from(s.frame_index) * 1000 * u128::from(rate.den) / u128::from(rate.num)) as u64;
        let cue = cues.iter().min_by_key(|cue| {
            telemetry_frame_index(cue.start.ticks, cue.start.timescale, rate)
                .unwrap_or(u64::MAX)
                .abs_diff(s.frame_index)
        });
        if let Some(mut t) = cue.and_then(|cue| telemetry_at(std::slice::from_ref(cue), ms)) {
            t.altitude_change_m = match (prior, t.altitude_m) {
                (Some(a), Some(b)) => {
                    let n = i128::from(b.numerator) * i128::from(a.denominator)
                        - i128::from(a.numerator) * i128::from(b.denominator);
                    let d = u128::from(b.denominator) * u128::from(a.denominator);
                    i64::try_from(n)
                        .ok()
                        .and_then(|n| u64::try_from(d).ok().and_then(|d| Rational::new(n, d)))
                        .map(Into::into)
                }
                _ => None,
            };
            prior = t.altitude_m;
            s.telemetry = Some(t);
        }
    }
}

fn milli(value: ExactValue) -> i128 {
    i128::from(value.numerator) * 1000 / i128::from(value.denominator)
}

/// Windows of 3, 5 and 8 seconds with even camera work, best first and without
/// overlaps. Planners cut their clips from these.
pub fn rank_candidates(
    samples: &[SampleMetrics],
    frame_count: u64,
    rate: FrameRate,
) -> Vec<Candidate> {
    if samples.is_empty() {
        return vec![];
    }
    let rated: Vec<(i64, ShotKind)> = qualities(samples)
        .iter()
        .zip(samples)
        .map(|(quality, s)| (quality.0, kind_of(s.track)))
        .collect();
    let mut all = Vec::new();
    for seconds in [3u32, 5, 8] {
        let length = rate.frames_for_seconds(seconds).max(1);
        let mut start = 0;
        while start + length <= frame_count {
            let end = start + length;
            let from = samples.partition_point(|s| s.frame_index < start);
            let to = samples.partition_point(|s| s.frame_index < end);
            start += rate.sample_step();
            let window = &rated[from..to];
            if window.is_empty() {
                continue;
            }
            let count = window.len() as i64;
            let mean = window.iter().map(|(q, _)| q).sum::<i64>() / count;
            // One bad moment is visible, so the worst sample counts too.
            let worst = window.iter().map(|(q, _)| *q).min().unwrap_or(0);
            let kind = shots::dominant(window.iter().map(|(_, k)| *k));
            let same = window.iter().filter(|(_, k)| *k == kind).count() as i64;
            let mut score = (mean * 3 + worst) / 4 + i64::from(seconds) * 4;
            if same * 10 < count * 8 {
                score -= 160;
            }
            if !kind.is_calm() {
                score -= 200;
            }
            let score = score.clamp(0, 1000) as u16;
            if score < 350 {
                continue;
            }
            let mut reasons = vec![format!("camera move: {}", kind.name())];
            if samples[from..to].iter().all(|s| s.sharpness >= 18) {
                reasons.push("consistently sharp".into());
            }
            if worst >= 700 {
                reasons.push("steady and well exposed".into());
            }
            all.push(Candidate {
                source_in_frame: end - length,
                source_out_frame: end,
                score,
                reasons,
            });
        }
    }
    all.sort_by_key(|c| std::cmp::Reverse(c.score));
    let mut chosen: Vec<Candidate> = Vec::new();
    for c in all {
        if chosen.iter().all(|x| {
            c.source_out_frame <= x.source_in_frame || c.source_in_frame >= x.source_out_frame
        }) {
            chosen.push(c);
            if chosen.len() == 24 {
                break;
            }
        }
    }
    chosen
}

pub fn analyze(
    proxy: &Path,
    srt: Option<&Path>,
    rate: FrameRate,
    frame_count: u64,
) -> Result<AnalysisReport, String> {
    analyze_with(proxy, srt, rate, frame_count, Ffmpeg::path())
}

pub fn analyze_with(
    proxy: &Path,
    srt: Option<&Path>,
    rate: FrameRate,
    frame_count: u64,
    ffmpeg: Ffmpeg,
) -> Result<AnalysisReport, String> {
    let Measured {
        mut samples,
        fingerprints,
    } = measure_proxy(proxy, rate, ffmpeg)?;
    if let Some(path) = srt
        && let Ok(text) = fs::read_to_string(path)
    {
        attach_telemetry(&mut samples, &parse_srt(&text, ReadBudget::default()), rate);
    }
    let shots = find_shots(&samples, &fingerprints, frame_count, rate);
    let candidates = rank_candidates(&samples, frame_count, rate);
    Ok(AnalysisReport {
        version: REPORT_VERSION,
        frame_rate: rate,
        frame_count,
        samples,
        shots,
        candidates,
    })
}
/// A cached report is reusable only when it was produced with the same schema
/// version, the same requested frame rate and the same input frame count. The
/// rate is part of the key because sample steps, window lengths and telemetry
/// frame indices are all derived from it: with the same `frame_count` but a
/// different rate (e.g. a CLI `--fps-num/--fps-den` override), the stored
/// sample/candidate mapping refers to different source frames.
fn cache_matches(report: &AnalysisReport, rate: FrameRate, frame_count: u64) -> bool {
    report.version == REPORT_VERSION
        && report.frame_rate == rate
        && report.frame_count == frame_count
}

pub fn cached_report(
    path: &Path,
    proxy: &Path,
    srt: Option<&Path>,
    rate: FrameRate,
    frame_count: u64,
) -> Result<AnalysisReport, String> {
    cached_report_with(path, proxy, srt, rate, frame_count, Ffmpeg::path())
}

/// [`cached_report`] with an explicit FFmpeg program and cancellation; a
/// cancelled or failed analysis never writes the cache.
pub fn cached_report_with(
    path: &Path,
    proxy: &Path,
    srt: Option<&Path>,
    rate: FrameRate,
    frame_count: u64,
    ffmpeg: Ffmpeg,
) -> Result<AnalysisReport, String> {
    if let Ok(bytes) = fs::read(path)
        && let Ok(report) = serde_json::from_slice::<AnalysisReport>(&bytes)
        && cache_matches(&report, rate, frame_count)
    {
        return Ok(report);
    }
    let report = analyze_with(proxy, srt, rate, frame_count, ffmpeg)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(
        path,
        serde_json::to_vec(&report).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        env,
        time::{SystemTime, UNIX_EPOCH},
    };
    /// A steady move with the given pan (hundredths of a percent per second).
    fn moving(pan: i32) -> Track {
        Track::Ok(motion::CameraMotion {
            pan,
            ..Default::default()
        })
    }
    #[test]
    fn exact_rates_map_frames_and_telemetry_time() {
        assert_eq!(FrameRate::new(30000, 1001).unwrap().frame_at_ms(1000), 29);
        assert_eq!(FrameRate::new(60000, 1001).unwrap().frame_at_ms(1000), 59);
        assert_eq!(FrameRate::new(30000, 1001).unwrap().frame_at_ms(2000), 59);
        assert_eq!(
            telemetry_frame_index(1000, 1000, FrameRate::new(30000, 1001).unwrap()),
            Some(29)
        );
        assert_eq!(
            telemetry_frame_index(1000, 1000, FrameRate::new(60000, 1001).unwrap()),
            Some(59)
        );
        let text = "1\n00:00:01,000 --> 00:00:01,500\n<font>rel_alt: 12.5</font> H.S: 3.2 ISO: 100 SS: 1/120 EV: -0.3\n";
        let cues = parse_srt(text, ReadBudget::default());
        let mut samples = vec![SampleMetrics {
            frame_index: 29,
            mean_luma: 100,
            clipped_per_mille: 0,
            sharpness: 20,
            motion: 5,
            warmth: 0,
            green: 0,
            track: moving(300),
            telemetry: None,
        }];
        attach_telemetry(&mut samples, &cues, FrameRate::new(30000, 1001).unwrap());
        assert_eq!(samples[0].telemetry.as_ref().unwrap().time_ms, 967);
    }
    fn series(kind: &str) -> Vec<SampleMetrics> {
        (0..400)
            .map(|i| {
                let (luma, sharp, track) = match kind {
                    "dark" => (2, 40, moving(300)),
                    "blur" => (100, 1, moving(300)),
                    "still" => (100, 40, moving(0)),
                    "lost" => (100, 40, Track::Lost),
                    "shaky" => (
                        100,
                        40,
                        Track::Ok(motion::CameraMotion {
                            pan: 300,
                            jitter: 300,
                            ..Default::default()
                        }),
                    ),
                    _ => (110, 40, moving(300)),
                };
                SampleMetrics {
                    frame_index: i * 15,
                    mean_luma: luma,
                    clipped_per_mille: if kind == "dark" { 1000 } else { 0 },
                    sharpness: sharp,
                    motion: 5,
                    warmth: 0,
                    green: 0,
                    track,
                    telemetry: None,
                }
            })
            .collect()
    }
    #[test]
    fn windows_reject_bad_pictures_and_keep_calm_ones() {
        let rate = FrameRate::new(30, 1).unwrap();
        for k in ["dark", "blur", "lost", "shaky"] {
            assert!(rank_candidates(&series(k), 6000, rate).is_empty(), "{k}");
        }
        // Holding still is a valid shot, a slow move is a better one.
        let still = rank_candidates(&series("still"), 6000, rate);
        let slow = rank_candidates(&series("slow move"), 6000, rate);
        assert!(still[0].score > 800, "{:?}", still[0]);
        assert!(slow[0].score > still[0].score);
    }
    #[test]
    fn a_recording_is_divided_into_shots_without_gaps() {
        let rate = FrameRate::new(30, 1).unwrap();
        let mut samples = series("slow move");
        for (i, s) in samples.iter_mut().enumerate() {
            s.track = match i {
                0..60 => moving(300),
                60..62 => moving(-300), // a blip, too short for a shot
                62..100 => moving(300),
                100..160 => Track::Ok(motion::CameraMotion {
                    zoom: 400,
                    ..Default::default()
                }),
                _ => moving(0),
            };
        }
        let shots = find_shots(&samples, &[], 6000, rate);
        assert_eq!(shots[0].source_in_frame, 0);
        assert_eq!(shots.last().unwrap().source_out_frame, 6000);
        for pair in shots.windows(2) {
            assert_eq!(pair[0].source_out_frame, pair[1].source_in_frame);
        }
        for shot in &shots {
            let length = shot.source_out_frame - shot.source_in_frame;
            assert!((90..=360).contains(&length), "{shot:?}");
        }
        let kinds: Vec<_> = shots.iter().map(|s| s.kind).collect();
        assert!(kinds.contains(&ShotKind::PanRight));
        assert!(kinds.contains(&ShotKind::PushIn));
        assert!(kinds.contains(&ShotKind::Still));
        assert!(!kinds.contains(&ShotKind::PanLeft));
    }
    fn fixture_report(rate: FrameRate) -> AnalysisReport {
        AnalysisReport {
            version: REPORT_VERSION,
            frame_rate: rate,
            frame_count: 600,
            samples: vec![SampleMetrics {
                frame_index: 15,
                mean_luma: 100,
                clipped_per_mille: 0,
                sharpness: 20,
                motion: 5,
                warmth: 0,
                green: 0,
                track: moving(300),
                telemetry: None,
            }],
            shots: vec![],
            candidates: vec![Candidate {
                source_in_frame: 30,
                source_out_frame: 180,
                score: 900,
                reasons: vec!["fixture".into()],
            }],
        }
    }
    #[test]
    fn cache_hit_requires_version_rate_and_frame_count() {
        let rate = FrameRate::new(30000, 1001).unwrap();
        let doubled = FrameRate::new(60000, 1001).unwrap();
        let report = fixture_report(rate);
        assert!(cache_matches(&report, rate, 600));
        // Same frame count, different requested rate: the stored samples and
        // candidate windows were derived from `rate`, so they no longer apply.
        assert!(!cache_matches(&report, doubled, 600));
        assert!(!cache_matches(&report, rate, 601));
        let mut outdated = fixture_report(rate);
        outdated.version = REPORT_VERSION - 1;
        assert!(!cache_matches(&outdated, rate, 600));
    }
    #[test]
    fn cached_report_reuses_same_rate_and_recomputes_on_rate_change() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = env::temp_dir().join(format!("aero-analysis-cache-{unique}"));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("report.json");
        let rate = FrameRate::new(30000, 1001).unwrap();
        fs::write(&path, serde_json::to_vec(&fixture_report(rate)).unwrap()).unwrap();
        // The proxy does not exist: a same-rate hit must return the stored
        // mapping without ever reaching ffmpeg.
        let hit = cached_report(&path, Path::new("missing-proxy.mp4"), None, rate, 600).unwrap();
        assert_eq!(hit.frame_rate, rate);
        assert_eq!(hit.candidates[0].source_in_frame, 30);
        // Same frame count with an overridden rate must not reuse it; the
        // re-analysis runs and fails on the absent media instead of lying.
        let doubled = FrameRate::new(60000, 1001).unwrap();
        let error =
            cached_report(&path, Path::new("missing-proxy.mp4"), None, doubled, 600).unwrap_err();
        assert!(error.contains("ffmpeg"), "unexpected error: {error}");
        fs::remove_dir_all(&dir).unwrap();
    }
    #[test]
    fn explicit_program_is_used_and_cancellation_kills_the_child() {
        let rate = FrameRate::new(30, 1).unwrap();
        // An explicit program never falls back to PATH.
        let missing = Ffmpeg {
            program: Path::new("aero-no-such-ffmpeg"),
            cancel: None,
        };
        let error = measure_proxy(Path::new("x.mp4"), rate, missing)
            .map(|_| ())
            .unwrap_err();
        assert!(error.starts_with("launch ffmpeg"), "{error}");
        // Already cancelled: nothing is launched and no cache is written.
        let cancel = AtomicBool::new(true);
        let dir = env::temp_dir().join(format!(
            "aero-analysis-cancel-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let path = dir.join("report.json");
        let cancelled = Ffmpeg {
            program: Path::new("aero-no-such-ffmpeg"),
            cancel: Some(&cancel),
        };
        let error =
            cached_report_with(&path, Path::new("x.mp4"), None, rate, 600, cancelled).unwrap_err();
        assert_eq!(error, CANCELLED);
        assert!(!path.exists());
        // A running child is killed and reaped: without the kill this
        // long-running command would block `wait` for a minute.
        let mut command = if cfg!(windows) {
            let mut c = Command::new("ping");
            c.args(["-n", "60", "127.0.0.1"]);
            c
        } else {
            let mut c = Command::new("sleep");
            c.arg("60");
            c
        };
        let cancel = AtomicBool::new(false);
        let started = std::time::Instant::now();
        thread::scope(|scope| {
            scope.spawn(|| {
                thread::sleep(Duration::from_millis(300));
                cancel.store(true, Ordering::Release);
            });
            let running = Ffmpeg {
                program: Path::new("unused"),
                cancel: Some(&cancel),
            };
            assert_eq!(
                stream_frames(&mut command, running, 1 << 20, |_| ()).unwrap_err(),
                CANCELLED
            );
        });
        assert!(started.elapsed() < Duration::from_secs(20));
    }
    #[test]
    fn same_samples_map_to_different_windows_when_rate_changes() {
        let rate30 = FrameRate::new(30, 1).unwrap();
        let rate60 = FrameRate::new(60, 1).unwrap();
        let at_30 = rank_candidates(&series("ideal"), 6000, rate30);
        let at_60 = rank_candidates(&series("ideal"), 6000, rate60);
        assert!(!at_30.is_empty() && !at_60.is_empty());
        let length = |c: &Candidate| c.source_out_frame - c.source_in_frame;
        // 3/5/8 s windows are 90/150/240 frames at 30 fps and 180/300/480 at 60:
        // no window from one mapping is valid for the other, which is why the
        // rate gates the cache.
        assert!(
            at_60
                .iter()
                .all(|c| !at_30.iter().any(|d| length(d) == length(c))),
            "rate 30 windows: {:?}, rate 60 windows: {:?}",
            at_30.iter().map(length).collect::<Vec<_>>(),
            at_60.iter().map(length).collect::<Vec<_>>()
        );
    }
    #[test]
    fn only_the_last_half_metre_counts_as_near_ground() {
        let at = |numerator, denominator| SampleMetrics {
            telemetry: Some(TelemetryFeatures {
                time_ms: 100_000,
                altitude_m: Some(ExactValue {
                    numerator,
                    denominator,
                }),
                altitude_change_m: None,
                horizontal_speed_mps: None,
                iso: None,
                shutter_seconds: None,
                ev: None,
                gimbal_pitch_deg: None,
            }),
            ..series("slow move").remove(200)
        };
        // Mini 3 cruise altitude is a few metres above ground, and a flight
        // into a valley is below the take-off point.
        assert!(!at(125, 10).near_ground());
        assert!(!at(-40, 1).near_ground());
        assert!(at(45, 100).near_ground());
        assert_eq!(
            shots::sample_quality(&at(45, 100)).0,
            shots::sample_quality(&at(125, 10)).0 - 220
        );
    }

    /// A smooth random landscape that can be sampled anywhere.
    fn terrain(x: f32, y: f32) -> f32 {
        #![allow(clippy::float_arithmetic)]
        let corner = |ix: i32, iy: i32| {
            let mut h =
                (ix as u32).wrapping_mul(0x9E37_79B1) ^ (iy as u32).wrapping_mul(0x85EB_CA6B);
            h = (h ^ (h >> 15)).wrapping_mul(0x2C1B_3C6D);
            h = (h ^ (h >> 12)).wrapping_mul(0x297A_2D39);
            ((h ^ (h >> 15)) & 0xFFFF) as f32 / 65535.0
        };
        let layer = |x: f32, y: f32| {
            let (fx, fy) = (x - x.floor(), y - y.floor());
            let (ix, iy) = (x.floor() as i32, y.floor() as i32);
            let ease = |t: f32| t * t * (3.0 - 2.0 * t);
            let (u, v) = (ease(fx), ease(fy));
            let top = corner(ix, iy) * (1.0 - u) + corner(ix + 1, iy) * u;
            let low = corner(ix, iy + 1) * (1.0 - u) + corner(ix + 1, iy + 1) * u;
            top * (1.0 - v) + low * v
        };
        90.0 * layer(x / 40.0, y / 40.0)
            + 70.0 * layer(x / 13.0, y / 13.0)
            + 50.0 * layer(x / 5.0, y / 5.0)
    }

    /// Film `terrain` for `seconds` at 6 frames per second; `camera` gives the
    /// view centre in pixels and the zoom factor at a time in seconds.
    fn film(seconds: f32, camera: impl Fn(f32) -> (f32, f32, f32)) -> Vec<Shot> {
        #![allow(clippy::float_arithmetic)]
        let rate = FrameRate::new(30, 1).unwrap();
        let mut meter = Meter::new(rate);
        let frames = (seconds * 6.0) as usize;
        for n in 0..frames {
            let picture = |t: f32| -> Vec<u8> {
                let (cx, cy, zoom) = camera(t);
                (0..motion::PIXELS)
                    .map(|i| {
                        let x = (i % motion::WIDTH) as f32 - 160.0;
                        let y = (i / motion::WIDTH) as f32 - 90.0;
                        terrain(cx + x / zoom, cy + y / zoom) as u8
                    })
                    .collect()
            };
            let t = n as f32 / 6.0;
            meter.push(&picture(t), (0, 0));
            meter.push_near(&picture(t + rate.near_step() as f32 / 30.0));
        }
        let measured = meter.finish();
        find_shots(
            &measured.samples,
            &measured.fingerprints,
            frames as u64 * rate.motion_step(),
            rate,
        )
    }

    #[test]
    fn camera_moves_are_recognised_from_the_picture() {
        #![allow(clippy::float_arithmetic)]
        // 1 % of the frame width is 3.2 px, of the height 1.8 px.
        type Camera = fn(f32) -> (f32, f32, f32);
        let calm: [(ShotKind, Camera); 7] = [
            (ShotKind::Still, |_| (500.0, 500.0, 1.0)),
            (ShotKind::PanRight, |t| (500.0 + 6.4 * t, 500.0, 1.0)),
            (ShotKind::PanLeft, |t| (500.0 - 16.0 * t, 500.0, 1.0)),
            (ShotKind::Forward, |t| (500.0, 500.0 - 5.4 * t, 1.0)),
            (ShotKind::Backward, |t| (500.0, 500.0 + 5.4 * t, 1.0)),
            (ShotKind::PushIn, |t| (500.0, 500.0, 1.0 + 0.02 * t)),
            (ShotKind::PullOut, |t| (500.0, 500.0, 1.6 - 0.03 * t)),
        ];
        for (kind, camera) in calm {
            let shots = film(8.0, camera);
            assert_eq!(shots.len(), 1, "{kind:?}: {shots:?}");
            assert_eq!(shots[0].kind, kind, "{shots:?}");
            assert!(shots[0].score >= 850, "{kind:?}: {shots:?}");
        }
        // Gusts of wind and an aimless fast sweep are not usable.
        let shaky = film(8.0, |t| {
            (
                500.0 + 9.0 * (9.0 * t).sin() + 6.0 * (17.0 * t).sin(),
                500.0 + 8.0 * (11.0 * t).sin(),
                1.0,
            )
        });
        let sweep = film(8.0, |t| {
            (500.0 + 220.0 * t, 500.0 + 60.0 * (3.0 * t).sin(), 1.0)
        });
        for shots in [shaky, sweep] {
            assert!(shots.iter().all(|s| s.score < 500), "{shots:?}");
            assert!(
                shots.iter().all(|s| s.kind == ShotKind::Restless),
                "{shots:?}"
            );
        }
    }

    #[test]
    fn a_fast_even_flight_is_no_shaking() {
        #![allow(clippy::float_arithmetic)]
        // Low over the ground, two thirds of the picture a second.
        let even = film(5.0, |t| (500.0, 900.0 - 120.0 * t, 1.0));
        assert_eq!(even.len(), 1, "{even:?}");
        assert_eq!(even[0].kind, ShotKind::Forward, "{even:?}");
        assert!(even[0].speed > 3_000, "{even:?}");
        assert!(even[0].score >= 800, "{even:?}");
        assert!(even[0].issues.is_empty(), "{even:?}");
        // The same speed, but the drone is thrown about.
        let thrown = film(5.0, |t| {
            (
                500.0 + 45.0 * (8.0 * t).sin(),
                900.0 - 120.0 * t + 50.0 * (13.0 * t).sin(),
                1.0,
            )
        });
        assert!(thrown.iter().all(|s| s.score < 600), "{thrown:?}");
    }

    #[test]
    fn a_picture_that_swings_back_is_worse_than_one_that_goes_on() {
        #![allow(clippy::float_arithmetic)]
        let on = film(4.0, |t| (500.0, 900.0 - 60.0 * t, 1.0));
        let back = film(4.0, |t| (500.0, 900.0 - 60.0 * (t - 2.0).abs(), 1.0));
        let worst = |shots: &[Shot]| shots.iter().map(|s| s.score).min().unwrap();
        assert!(worst(&on) >= 800, "{on:?}");
        assert!(worst(&back) + 100 < worst(&on), "{back:?}");
    }

    #[test]
    fn a_cut_inside_a_video_ends_the_shot() {
        // The same flight before and after, but one picture is all different.
        let samples: Vec<SampleMetrics> = (0..20)
            .map(|i| SampleMetrics {
                frame_index: i * 15,
                mean_luma: 120,
                clipped_per_mille: 0,
                sharpness: 100,
                motion: if i == 9 { 40 } else { 8 },
                warmth: 0,
                green: 0,
                track: moving(300),
                telemetry: None,
            })
            .collect();
        let rate = FrameRate::new(30, 1).unwrap();
        let shots = shots::find_shots(&samples, &[], 300, rate);
        let parts: Vec<_> = shots
            .iter()
            .map(|s| (s.source_in_frame, s.source_out_frame))
            .collect();
        assert_eq!(parts, [(0, 135), (135, 300)]);
        // No clip may run over it.
        let poor: Vec<u64> = shots::qualities(&samples)
            .iter()
            .zip(&samples)
            .filter(|(quality, _)| quality.0 < 500)
            .map(|(_, s)| s.frame_index)
            .collect();
        assert_eq!(poor, [120, 135]);
    }

    #[test]
    fn alike_pictures_are_found_despite_exposure() {
        let shots = film(4.0, |_| (500.0, 500.0, 1.0));
        let other = film(4.0, |_| (4500.0, 900.0, 1.0));
        let print = &shots[0].fingerprint;
        assert_eq!(shots::likeness(print, print), 1000);
        assert!(shots::likeness(print, &other[0].fingerprint) < 600);
        assert_eq!(shots::likeness(print, ""), 0);
    }
}
