//! Deterministic, low-cost proxy analysis. Image scores use integer units;
//! frame/time mapping remains exact rational arithmetic throughout.
use aero_dji::{Claim, Field, Rational, ReadBudget, SrtCue, Value, parse_srt};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path, process::Command};

pub const REPORT_VERSION: u32 = 2;
const WIDTH: usize = 160;
const HEIGHT: usize = 90;
const PIXELS: usize = WIDTH * HEIGHT;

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
    pub fn sample_step(self) -> u64 {
        (u64::from(self.num) + 2 * u64::from(self.den) - 1) / (2 * u64::from(self.den))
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub telemetry: Option<TelemetryFeatures>,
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
    pub candidates: Vec<Candidate>,
}

/// Decode frames selected by integer source frame number. With fixed CFR proxy,
/// one sample every ceil(rate/2) frames is approximately two samples/sec.
pub fn sample_proxy(proxy: &Path, rate: FrameRate) -> Result<Vec<(u64, Vec<u8>)>, String> {
    let step = rate.sample_step();
    let filter =
        format!("select=not(mod(n\\,{step})),scale={WIDTH}:{HEIGHT}:flags=area,format=gray");
    let out = Command::new("ffmpeg")
        .args(["-v", "error", "-i"])
        .arg(proxy)
        .args([
            "-vf",
            &filter,
            "-fps_mode",
            "passthrough",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "gray",
            "-",
        ])
        .output()
        .map_err(|e| format!("launch ffmpeg: {e}"))?;
    if !out.status.success() {
        return Err(format!(
            "ffmpeg failed: {}",
            String::from_utf8_lossy(&out.stderr)
        ));
    }
    if out.stdout.len() % PIXELS != 0 {
        return Err("ffmpeg returned a partial frame".into());
    }
    let chunks = out.stdout.as_chunks::<PIXELS>().0;
    Ok(chunks
        .iter()
        .enumerate()
        .map(|(i, p)| ((i as u64) * step, p.to_vec()))
        .collect())
}

pub fn measure_samples(frames: &[(u64, Vec<u8>)]) -> Vec<SampleMetrics> {
    let mut previous: Option<&[u8]> = None;
    frames
        .iter()
        .map(|(index, p)| {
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
            let motion = previous
                .map(|q| {
                    (p.iter()
                        .zip(q)
                        .map(|(&a, &b)| u64::from(a.abs_diff(b)))
                        .sum::<u64>()
                        / PIXELS as u64) as u8
                })
                .unwrap_or(0);
            previous = Some(p);
            SampleMetrics {
                frame_index: *index,
                mean_luma: (sum / PIXELS as u64) as u8,
                clipped_per_mille: (clipped * 1000 / PIXELS) as u16,
                sharpness,
                motion,
                telemetry: None,
            }
        })
        .collect()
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

fn quality(s: &SampleMetrics, frame: u64, total: u64, rate: FrameRate, telemetry: bool) -> i64 {
    let mut score = 1000i64;
    if s.mean_luma < 35 {
        score -= 500;
    } else if s.mean_luma < 55 {
        score -= 220;
    }
    if s.clipped_per_mille > 100 {
        score -= 450;
    } else if s.clipped_per_mille > 30 {
        score -= 180;
    }
    if s.sharpness < 5 {
        score -= 750;
    } else if s.sharpness < 18 {
        score -= 180;
    }
    if s.motion < 2 {
        score -= 700;
    } else if s.motion > 45 {
        score -= 220;
    }
    let edge = rate.frames_for_seconds(4);
    if frame < edge || total.saturating_sub(frame) < edge {
        score -= 320;
    }
    if telemetry
        && s.telemetry
            .as_ref()
            .and_then(|t| t.altitude_m)
            .is_some_and(|a| i128::from(a.numerator) < 500 * i128::from(a.denominator))
    {
        score -= 220;
    }
    score.max(0)
}

fn milli(value: ExactValue) -> i128 {
    i128::from(value.numerator) * 1000 / i128::from(value.denominator)
}

fn range_milli(values: impl Iterator<Item = ExactValue>) -> Option<i128> {
    let mut values = values.map(milli);
    let first = values.next()?;
    let second = values.next()?;
    let (min, max) = values.fold((first.min(second), first.max(second)), |(lo, hi), value| {
        (lo.min(value), hi.max(value))
    });
    Some(max - min)
}

fn window_adjustment(samples: &[&SampleMetrics]) -> (i64, bool) {
    let motions: Vec<i64> = samples
        .iter()
        .skip(1)
        .map(|sample| i64::from(sample.motion))
        .collect();
    let jerk = motions
        .windows(2)
        .map(|pair| (pair[1] - pair[0]).abs())
        .sum::<i64>()
        / motions.len().saturating_sub(1).max(1) as i64;
    let smooth = motions.len() < 2 || jerk <= 12;
    let mut adjustment = 0;
    let sharp_count = samples
        .iter()
        .filter(|sample| sample.sharpness >= 18)
        .count();
    if sharp_count * 2 < samples.len() {
        // A single sharp frame cannot rescue a window dominated by blur.
        adjustment -= 400;
    }
    if smooth && motions.iter().any(|&motion| motion >= 2) {
        adjustment += 70;
    } else if jerk > 28 {
        adjustment -= 220;
    }

    if let Some(spread) = range_milli(
        samples
            .iter()
            .filter_map(|sample| sample.telemetry.as_ref()?.horizontal_speed_mps),
    ) {
        if spread <= 3_000 {
            adjustment += 80;
        } else if spread > 8_000 {
            adjustment -= 100;
        }
    }
    if range_milli(
        samples
            .iter()
            .filter_map(|sample| sample.telemetry.as_ref()?.altitude_m),
    )
    .is_some_and(|spread| spread <= 5_000)
    {
        adjustment += 40;
    }
    (adjustment, smooth)
}

/// Candidate rules: try exact 3, 5 and 8 second windows, average integer sample
/// quality, then greedily retain highest-scoring non-overlapping windows.
pub fn rank_candidates(
    samples: &[SampleMetrics],
    frame_count: u64,
    rate: FrameRate,
) -> Vec<Candidate> {
    if samples.is_empty() {
        return vec![];
    }
    let telem = samples.iter().any(|s| s.telemetry.is_some());
    let mut all = Vec::new();
    for seconds in [3, 5, 8] {
        let length = rate.frames_for_seconds(seconds).max(1);
        let mut start = 0;
        while start + length <= frame_count {
            let end = start + length;
            let selected: Vec<_> = samples
                .iter()
                .filter(|s| s.frame_index >= start && s.frame_index < end)
                .collect();
            if !selected.is_empty() {
                let base_score = selected
                    .iter()
                    .map(|s| quality(s, s.frame_index, frame_count, rate, telem))
                    .sum::<i64>()
                    / selected.len() as i64;
                let (adjustment, smooth) = window_adjustment(&selected);
                let score = (base_score + adjustment).clamp(0, 1000) as u16;
                if score >= 350 {
                    let mut reasons = Vec::new();
                    if selected
                        .iter()
                        .all(|s| s.mean_luma >= 55 && s.clipped_per_mille <= 30)
                    {
                        reasons.push("well exposed with little clipping".into());
                    }
                    if selected.iter().all(|s| s.sharpness >= 18) {
                        reasons.push("consistently sharp".into());
                    }
                    if selected.iter().any(|s| (2..=45).contains(&s.motion)) {
                        reasons.push("visible, controlled motion".into());
                    }
                    if smooth && selected.len() > 2 {
                        reasons.push("smooth motion across the window".into());
                    }
                    if selected
                        .iter()
                        .filter_map(|s| s.telemetry.as_ref())
                        .any(|t| t.horizontal_speed_mps.is_some() || t.altitude_m.is_some())
                    {
                        reasons.push("DJI telemetry supports the shot".into());
                    }
                    if selected.iter().filter_map(|s| s.telemetry.as_ref()).count() > 1
                        && (range_milli(
                            selected
                                .iter()
                                .filter_map(|s| s.telemetry.as_ref()?.horizontal_speed_mps),
                        )
                        .is_some_and(|spread| spread <= 3_000)
                            || range_milli(
                                selected
                                    .iter()
                                    .filter_map(|s| s.telemetry.as_ref()?.altitude_m),
                            )
                            .is_some_and(|spread| spread <= 5_000))
                    {
                        reasons.push("altitude or speed stays consistent".into());
                    }
                    if reasons.is_empty() {
                        reasons.push("acceptable overall image quality".into());
                    }
                    all.push(Candidate {
                        source_in_frame: start,
                        source_out_frame: end,
                        score,
                        reasons,
                    });
                }
            }
            start += rate.sample_step();
        }
    }
    all.sort_by_key(|c| std::cmp::Reverse(c.score));
    let mut chosen: Vec<Candidate> = Vec::new();
    for c in all {
        if chosen.iter().all(|x| {
            c.source_out_frame <= x.source_in_frame || c.source_in_frame >= x.source_out_frame
        }) {
            chosen.push(c);
            if chosen.len() == 12 {
                break;
            }
        }
    }
    chosen.sort_by_key(|c| std::cmp::Reverse(c.score));
    chosen
}

pub fn analyze(
    proxy: &Path,
    srt: Option<&Path>,
    rate: FrameRate,
    frame_count: u64,
) -> Result<AnalysisReport, String> {
    let frames = sample_proxy(proxy, rate)?;
    let mut samples = measure_samples(&frames);
    if let Some(path) = srt
        && let Ok(text) = fs::read_to_string(path)
    {
        attach_telemetry(&mut samples, &parse_srt(&text, ReadBudget::default()), rate);
    }
    let candidates = rank_candidates(&samples, frame_count, rate);
    Ok(AnalysisReport {
        version: REPORT_VERSION,
        frame_rate: rate,
        frame_count,
        samples,
        candidates,
    })
}
pub fn cached_report(
    path: &Path,
    proxy: &Path,
    srt: Option<&Path>,
    rate: FrameRate,
    frame_count: u64,
) -> Result<AnalysisReport, String> {
    if let Ok(bytes) = fs::read(path)
        && let Ok(report) = serde_json::from_slice::<AnalysisReport>(&bytes)
        && report.version == REPORT_VERSION
        && report.frame_count == frame_count
    {
        return Ok(report);
    }
    let report = analyze(proxy, srt, rate, frame_count)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(
        path,
        serde_json::to_vec_pretty(&report).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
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
            telemetry: None,
        }];
        attach_telemetry(&mut samples, &cues, FrameRate::new(30000, 1001).unwrap());
        assert_eq!(samples[0].telemetry.as_ref().unwrap().time_ms, 967);
    }
    fn series(kind: &str) -> Vec<SampleMetrics> {
        (0..400)
            .map(|i| {
                let (luma, sharp, motion) = match kind {
                    "dark" => (2, 40, 8),
                    "blur" => (100, 1, 8),
                    "static" => (100, 40, 0),
                    "jerky" => (100, 40, if i % 2 == 0 { 0 } else { 60 }),
                    _ => (110, 40, 12),
                };
                SampleMetrics {
                    frame_index: i * 15,
                    mean_luma: luma,
                    clipped_per_mille: if kind == "dark" { 1000 } else { 0 },
                    sharpness: sharp,
                    motion,
                    telemetry: None,
                }
            })
            .collect()
    }
    #[test]
    fn windows_reject_dark_blurry_and_static_and_rank_ideal() {
        let rate = FrameRate::new(30, 1).unwrap();
        for k in ["dark", "blur", "static", "jerky"] {
            assert!(rank_candidates(&series(k), 6000, rate).is_empty(), "{k}");
        }
        let c = rank_candidates(&series("ideal"), 6000, rate);
        assert!(!c.is_empty());
        assert!(c[0].score > 800);
    }
}
