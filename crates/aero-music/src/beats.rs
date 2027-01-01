//! Where the beats, the bars and the high point of a recorded track are.
//!
//! The usual three steps: how strongly something new starts at each moment
//! (spectral flux), which tempo repeats best (autocorrelation), and the chain
//! of moments that is both strong and evenly spaced (dynamic programming, after
//! D. Ellis, "Beat Tracking by Dynamic Programming", 2007).

use rustfft::{FftPlanner, num_complex::Complex};
use serde::{Deserialize, Serialize};

/// Sample rate the tracker expects, mono.
pub const BEAT_SAMPLE_RATE: u32 = 22_050;
const WINDOW: usize = 1024;
const HOP: usize = 256;
const BANDS: usize = 32;
/// Moments per second.
const RATE: f32 = BEAT_SAMPLE_RATE as f32 / HOP as f32;
/// How strictly beats keep the tempo.
const TIGHTNESS: f32 = 130.0;
const SLOWEST_BPM: f32 = 62.0;
const FASTEST_BPM: f32 = 185.0;
/// Bars have four beats; almost all music used under films does.
const BAR: usize = 4;

/// The rhythm of one track. Times are milliseconds from its start.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rhythm {
    /// Tempo in hundredths of a beat per minute.
    pub bpm_x100: u32,
    pub beats_ms: Vec<u32>,
    /// Index of the first beat that starts a bar.
    pub first_bar: usize,
    /// Loudness of each beat, 0 to 1000 of the loudest.
    pub energy: Vec<u16>,
    /// The bar where the music opens up most.
    pub peak_ms: u32,
    pub length_ms: u32,
}

impl Rhythm {
    pub fn is_bar(&self, beat: usize) -> bool {
        beat >= self.first_bar && (beat - self.first_bar).is_multiple_of(BAR)
    }
}

/// What is known about a track before it is heard, because it was ordered so.
/// Whoever made it may have done something else, so it only leads the ear.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Expected {
    pub bpm: Option<u32>,
    pub peak_ms: Option<u32>,
}

struct Moments {
    /// How much starts at each moment, over all bands.
    onset: Vec<f32>,
    /// The same with the low notes counted more: people feel the beat in the
    /// kick and the bass, while cymbals often play between the beats.
    felt: Vec<f32>,
    /// Only the lowest bands (kick and bass).
    low: Vec<f32>,
    loudness: Vec<f32>,
    /// How many samples there were.
    samples: usize,
}

fn listen(samples: &[f32]) -> Moments {
    let fft = FftPlanner::<f32>::new().plan_fft_forward(WINDOW);
    let hann: Vec<f32> = (0..WINDOW)
        .map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / WINDOW as f32).cos())
        .collect();
    // Band edges in FFT bins, evenly spaced by ear from 40 Hz to 10 kHz.
    let edge = |i: usize| {
        let hz = 40.0 * (250f32).powf(i as f32 / BANDS as f32);
        ((hz * WINDOW as f32 / BEAT_SAMPLE_RATE as f32) as usize).max(i + 1)
    };
    let count = samples.len().saturating_sub(WINDOW) / HOP + 1;
    let mut buffer = vec![Complex::default(); WINDOW];
    let mut before = [0f32; BANDS];
    let mut out = Moments {
        onset: Vec::with_capacity(count),
        felt: Vec::with_capacity(count),
        low: Vec::with_capacity(count),
        loudness: Vec::with_capacity(count),
        samples: samples.len(),
    };
    for start in (0..count).map(|i| i * HOP) {
        let mut power = 0.0;
        for (i, slot) in buffer.iter_mut().enumerate() {
            let v = samples.get(start + i).copied().unwrap_or(0.0);
            power += v * v;
            *slot = Complex::new(v * hann[i], 0.0);
        }
        fft.process(&mut buffer);
        let mut onset = 0.0;
        let mut felt = 0.0;
        let mut low = 0.0;
        for (band, before) in before.iter_mut().enumerate() {
            let (from, to) = (edge(band), edge(band + 1).min(WINDOW / 2));
            let sum: f32 = buffer[from.min(to)..to.max(from + 1).min(WINDOW / 2)]
                .iter()
                .map(|c| c.norm())
                .sum();
            let level = (1.0 + 20.0 * sum).ln();
            let rise = (level - *before).max(0.0);
            *before = level;
            onset += rise;
            felt += rise * (0.4 + 2.6 * (1.0 - band as f32 / BANDS as f32).powi(3));
            if band < BANDS / 5 {
                low += rise;
            }
        }
        out.onset.push(onset);
        out.felt.push(felt);
        out.low.push(low);
        out.loudness.push((power / WINDOW as f32).sqrt());
    }
    out
}

/// Take away the slow level changes and scale to unit deviation, so quiet and
/// loud passages count the same.
fn flatten(values: &[f32]) -> Vec<f32> {
    let reach = (RATE * 0.5) as usize;
    let mut sums = Vec::with_capacity(values.len() + 1);
    sums.push(0f64);
    for v in values {
        sums.push(sums[sums.len() - 1] + f64::from(*v));
    }
    let mut out: Vec<f32> = values
        .iter()
        .enumerate()
        .map(|(i, v)| {
            let (from, to) = (i.saturating_sub(reach), (i + reach + 1).min(values.len()));
            (v - ((sums[to] - sums[from]) / (to - from) as f64) as f32).max(0.0)
        })
        .collect();
    let power = out.iter().map(|v| v * v).sum::<f32>() / out.len().max(1) as f32;
    let scale = power.sqrt().max(1e-6);
    out.iter_mut().for_each(|v| *v /= scale);
    out
}

/// Beat length in moments that repeats best. A tempo that is expected wins when
/// the music repeats in it about as well: broken rhythms often repeat as well
/// at four thirds of their own.
fn period(onset: &[f32], expected: Option<u32>) -> Option<f32> {
    let shortest = (60.0 * RATE / FASTEST_BPM) as usize;
    let longest = (60.0 * RATE / SLOWEST_BPM).ceil() as usize;
    if onset.len() < longest * 8 {
        return None;
    }
    let repeat = |lag: usize| -> f32 {
        let n = onset.len() - lag;
        onset[..n]
            .iter()
            .zip(&onset[lag..])
            .map(|(a, b)| a * b)
            .sum::<f32>()
            / n as f32
    };
    let table: Vec<f32> = (0..=longest * 4 + 4).map(repeat).collect();
    let at = |lag: f32| {
        let i = lag as usize;
        let part = lag - i as f32;
        table[i] * (1.0 - part) + table.get(i + 1).copied().unwrap_or(0.0) * part
    };
    let strength = |lag: f32| at(lag) + 0.5 * at(lag * 2.0) + 0.25 * at(lag * 4.0);
    let wanted = expected
        .map(|bpm| 60.0 * RATE / bpm.max(1) as f32)
        .filter(|lag| (shortest as f32..=longest as f32).contains(lag));
    let mut led = (0.0, 0.0);
    let mut best = (0.0, 0.0);
    let mut lag = shortest as f32;
    while lag <= longest as f32 {
        let bpm = 60.0 * RATE / lag;
        // People tap most music between 80 and 125.
        let taste = (-0.5 * ((bpm / 110.0).log2() / 0.75).powi(2)).exp();
        let strong = strength(lag);
        if strong * taste > best.0 {
            best = (strong * taste, lag);
        }
        if strong > led.0 && wanted.is_some_and(|w| (lag / w - 1.0).abs() < 0.04) {
            led = (strong, lag);
        }
        lag += 0.05;
    }
    if led.0 > 0.0 && led.0 * 2.0 > strength(best.1) {
        return Some(led.1);
    }
    (best.0 > 0.0).then_some(best.1)
}

/// The best evenly spaced chain of strong moments.
fn chain(onset: &[f32], period: f32) -> Vec<usize> {
    let (near, far) = ((period * 0.5) as usize, (period * 2.0) as usize);
    let cost: Vec<f32> = (near..=far)
        .map(|gap| -TIGHTNESS * (gap as f32 / period).ln().powi(2))
        .collect();
    let mut score = onset.to_vec();
    let mut from = vec![usize::MAX; onset.len()];
    for i in near..onset.len() {
        let mut best = (0.0, usize::MAX);
        for (k, cost) in cost.iter().enumerate() {
            let Some(previous) = i.checked_sub(near + k) else {
                break;
            };
            let value = score[previous] + cost;
            if value > best.0 {
                best = (value, previous);
            }
        }
        if best.1 != usize::MAX {
            score[i] += best.0;
            from[i] = best.1;
        }
    }
    // The chain ends at the best moment within the last two beats.
    let tail = onset.len().saturating_sub(far);
    let mut at = (tail..onset.len())
        .max_by(|a, b| score[*a].total_cmp(&score[*b]))
        .unwrap_or(0);
    let mut beats = vec![at];
    while from[at] != usize::MAX {
        at = from[at];
        beats.push(at);
    }
    beats.reverse();
    beats
}

/// Find the rhythm of mono samples at [`BEAT_SAMPLE_RATE`], or `None` when the
/// track is shorter than a few bars or silent.
pub fn find_rhythm(samples: &[f32]) -> Option<Rhythm> {
    expected_rhythm(samples, Expected::default())
}

/// The same for a track that was ordered with a tempo or a high point.
pub fn expected_rhythm(samples: &[f32], expected: Expected) -> Option<Rhythm> {
    let moments = listen(samples);
    let onset = flatten(&moments.onset);
    if onset.iter().all(|v| *v < 1e-3) {
        return None;
    }
    let period = period(&onset, expected.bpm)?;
    let beats = chain(&flatten(&moments.felt), period);
    if beats.len() < BAR * 2 {
        return None;
    }
    // A window hears a start half its length before its centre.
    let ms = |moment: usize| {
        ((moment * HOP + WINDOW / 2) as f32 * 1000.0 / BEAT_SAMPLE_RATE as f32) as u32
    };
    let near = |values: &[f32], i: usize| {
        values[i.saturating_sub(2)..(i + 3).min(values.len())]
            .iter()
            .copied()
            .fold(0.0, f32::max)
    };
    // Bars start where the low notes start.
    let low = flatten(&moments.low);
    let weight = |phase: usize| -> f32 {
        let hits: Vec<f32> = beats
            .iter()
            .skip(phase)
            .step_by(BAR)
            .map(|b| near(&low, *b))
            .collect();
        hits.iter().sum::<f32>() / hits.len().max(1) as f32
    };
    let first_bar = (0..BAR)
        .max_by(|a, b| weight(*a).total_cmp(&weight(*b)))
        .unwrap_or(0);

    let bpm_x100 = (6000.0 * RATE / steady_period(&beats, period)) as u32;
    let beats_ms: Vec<u32> = beats.iter().map(|b| ms(*b)).collect();
    let peak = expected
        .peak_ms
        .and_then(|at| rise_near(&loudness_of(&moments, &beats), &beats_ms, at));
    // The high point begins a bar.
    let first_bar = peak.map_or(first_bar, |beat| beat % BAR);
    Some(rhythm(
        &moments, &beats, beats_ms, bpm_x100, first_bar, peak,
    ))
}

/// The beat close to `at` where the music opens up, if it does.
fn rise_near(loud: &[f32], beats_ms: &[u32], at: u32) -> Option<usize> {
    let mean = |from: usize, to: usize| {
        let to = to.min(loud.len());
        loud[from.min(to)..to].iter().sum::<f32>() / to.saturating_sub(from).max(1) as f32
    };
    let whole = mean(0, loud.len()).max(1e-9);
    (BAR..loud.len().saturating_sub(BAR))
        .filter(|beat| beats_ms[*beat].abs_diff(at) <= 1500)
        .map(|beat| {
            let rise = (mean(beat, beat + BAR) - mean(beat - BAR, beat)) / whole;
            (beat, rise - beats_ms[beat].abs_diff(at) as f32 / 10_000.0)
        })
        .filter(|(_, rise)| *rise > 0.05)
        .max_by(|a, b| a.1.total_cmp(&b.1))
        .map(|(beat, _)| beat)
}

/// Where a track is nearly silent for longer than a second and a half although
/// it goes on afterwards, in milliseconds: people think the sound is broken.
pub fn silent_parts(samples: &[f32]) -> Vec<(u32, u32)> {
    const STEP_MS: u32 = 100;
    let step = (BEAT_SAMPLE_RATE * STEP_MS / 1000) as usize;
    let levels: Vec<f32> = samples
        .chunks(step)
        .map(|part| (part.iter().map(|v| v * v).sum::<f32>() / part.len() as f32).sqrt())
        .collect();
    let mut sorted = levels.clone();
    sorted.sort_by(f32::total_cmp);
    let usual = sorted.get(sorted.len() / 2).copied().unwrap_or(0.0);
    let quiet = |level: &f32| *level < usual / 10.0;
    let end = levels.iter().rposition(|l| !quiet(l)).unwrap_or(0);
    let mut out = Vec::new();
    let mut from = None;
    for (i, level) in levels.iter().take(end + 1).enumerate() {
        let at = i as u32 * STEP_MS;
        if quiet(level) {
            from.get_or_insert(at);
        } else if let Some(began) = from.take()
            && at - began > 1500
        {
            out.push((began, at));
        }
    }
    out
}

/// The rhythm of mono samples at [`BEAT_SAMPLE_RATE`] whose tempo is known: the
/// first bar begins with the first sample. `None` when there is not one bar.
pub fn known_rhythm(samples: &[f32], bpm: u32, peak_bar: Option<u32>) -> Option<Rhythm> {
    let moments = listen(samples);
    let long = samples.len() as u64 * 1000 / u64::from(BEAT_SAMPLE_RATE);
    let beats_ms: Vec<u32> = (0u32..)
        .map(|beat| beat * 60_000 / bpm.max(1))
        .take_while(|at| u64::from(*at) < long)
        .collect();
    let beats: Vec<usize> = beats_ms
        .iter()
        .map(|at| (*at as f32 / 1000.0 * RATE) as usize)
        .map(|moment| moment.min(moments.loudness.len().saturating_sub(1)))
        .collect();
    let peak = peak_bar
        .map(|bar| bar as usize * BAR)
        .filter(|beat| *beat < beats.len());
    (beats.len() >= BAR && !moments.loudness.is_empty())
        .then(|| rhythm(&moments, &beats, beats_ms, bpm * 100, 0, peak))
}

fn loudness_of(moments: &Moments, beats: &[usize]) -> Vec<f32> {
    beats
        .iter()
        .enumerate()
        .map(|(i, from)| {
            let to = beats.get(i + 1).copied().unwrap_or(moments.loudness.len());
            let span = &moments.loudness[*from..to.max(from + 1).min(moments.loudness.len())];
            (span.iter().map(|v| v * v).sum::<f32>() / span.len().max(1) as f32).sqrt()
        })
        .collect()
}

/// How loud each beat is and, unless it is known, where the music opens up.
fn rhythm(
    moments: &Moments,
    beats: &[usize],
    beats_ms: Vec<u32>,
    bpm_x100: u32,
    first_bar: usize,
    peak: Option<usize>,
) -> Rhythm {
    let loud = loudness_of(moments, beats);
    let loudest = loud.iter().copied().fold(1e-9, f32::max);
    let energy: Vec<u16> = loud.iter().map(|v| (v / loudest * 1000.0) as u16).collect();
    let peak = peak.unwrap_or_else(|| peak_beat(&loud, first_bar));
    Rhythm {
        bpm_x100,
        peak_ms: beats_ms[peak],
        beats_ms,
        first_bar,
        energy,
        length_ms: (moments.samples as f32 * 1000.0 / BEAT_SAMPLE_RATE as f32) as u32,
    }
}

/// Average beat length without the odd long or short gap.
fn steady_period(beats: &[usize], guess: f32) -> f32 {
    let gaps: Vec<f32> = beats
        .windows(2)
        .map(|w| (w[1] - w[0]) as f32)
        .filter(|gap| (gap / guess - 1.0).abs() < 0.1)
        .collect();
    if gaps.is_empty() {
        guess
    } else {
        gaps.iter().sum::<f32>() / gaps.len() as f32
    }
}

/// The bar after which the next four bars are most clearly louder than the four
/// before, preferring loud passages.
fn peak_beat(loud: &[f32], first_bar: usize) -> usize {
    let span = BAR * 4;
    let mean = |from: usize, to: usize| {
        let to = to.min(loud.len());
        if from >= to {
            0.0
        } else {
            loud[from..to].iter().sum::<f32>() / (to - from) as f32
        }
    };
    let whole = mean(0, loud.len()).max(1e-9);
    let mut best = (f32::MIN, first_bar);
    for beat in (first_bar + span..loud.len().saturating_sub(BAR * 2)).step_by(BAR) {
        let after = mean(beat, beat + span);
        let score = (after - mean(beat - span, beat)) / whole + 0.5 * after / whole;
        if score > best.0 {
            best = (score, beat);
        }
    }
    best.1.min(loud.len() - 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A drum pattern: a kick on every beat, louder on the first of each bar,
    /// and hats between. After `lift` beats a chord joins in.
    fn drums(bpm: f32, seconds: f32, lift: usize) -> Vec<f32> {
        let rate = BEAT_SAMPLE_RATE as f32;
        let mut out = vec![0f32; (seconds * rate) as usize];
        let beat = 60.0 / bpm * rate;
        let mut seed = 1u32;
        let mut noise = || {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            seed as f32 / u32::MAX as f32 * 2.0 - 1.0
        };
        for half in 0..(out.len() as f32 / beat * 2.0) as usize {
            let start = (half as f32 * beat / 2.0) as usize;
            let kick = half % 2 == 0;
            let bar = half % 8 == 0;
            for i in 0..2200.min(out.len() - start) {
                let t = i as f32 / rate;
                out[start + i] += if kick {
                    let level = if bar { 0.8 } else { 0.4 };
                    level * (std::f32::consts::TAU * 60.0 * t).sin() * (-t * 30.0).exp()
                } else {
                    0.12 * noise() * (-t * 90.0).exp()
                };
            }
        }
        let from = (lift as f32 * beat) as usize;
        for (i, v) in out.iter_mut().enumerate().skip(from) {
            let t = i as f32 / rate;
            *v += 0.35
                * [220.0, 277.2, 329.6]
                    .iter()
                    .map(|f| (std::f32::consts::TAU * f * t).sin())
                    .sum::<f32>()
                / 3.0;
        }
        out
    }

    #[test]
    fn beats_bars_and_the_lift_are_found() {
        for bpm in [84.0, 92.0, 120.0, 140.0] {
            let rhythm = find_rhythm(&drums(bpm, 60.0, 64)).unwrap();
            let found = rhythm.bpm_x100 as f32 / 100.0;
            assert!((found - bpm).abs() < 0.6, "{found} instead of {bpm}");
            let beat = 60_000.0 / bpm;
            let good = rhythm
                .beats_ms
                .iter()
                .filter(|ms| {
                    let part = (**ms as f32 / beat).fract();
                    part.min(1.0 - part) * beat < 40.0
                })
                .count();
            assert!(good * 100 >= rhythm.beats_ms.len() * 95, "{bpm}: {good}");
            let bar = rhythm.beats_ms[rhythm.first_bar] as f32 / (beat * 4.0);
            assert!((bar - bar.round()).abs() < 0.05, "{bpm}: bar at {bar}");
            assert!(rhythm.is_bar(rhythm.first_bar + 8) && !rhythm.is_bar(rhythm.first_bar + 1));
            let lift = rhythm.peak_ms as f32 / beat;
            assert!((lift - 64.0).abs() < 1.0, "{bpm}: lift at beat {lift}");
        }
    }

    #[test]
    fn a_known_tempo_is_not_guessed() {
        let samples = drums(97.0, 12.0, 20);
        let found = known_rhythm(&samples, 97, Some(3)).unwrap();
        assert_eq!(found.bpm_x100, 9700);
        assert_eq!(&found.beats_ms[..4], &[0, 618, 1237, 1855]);
        assert_eq!((found.first_bar, found.peak_ms), (0, 12 * 60_000 / 97));
        assert_eq!(found.energy.len(), found.beats_ms.len());
        assert_eq!(found.length_ms, 12_000);
        // Without a bar it is found by loudness, also past the end.
        assert!(known_rhythm(&samples, 97, Some(99)).is_some());
        assert!(known_rhythm(&samples[..100], 97, None).is_none());
    }

    #[test]
    fn what_was_ordered_leads_the_ear() {
        // Three hits over each bar of four: many hear 72 as 54 or 108.
        let (bpm, rate) = (72.0, BEAT_SAMPLE_RATE as f32);
        let mut samples = drums(bpm, 60.0, 32);
        let beat = 60.0 / bpm * rate;
        for hit in 0..(samples.len() as f32 / (beat * 2.0 / 3.0)) as usize {
            let start = (hit as f32 * beat * 2.0 / 3.0) as usize;
            for i in 0..2200.min(samples.len() - start) {
                let t = i as f32 / rate;
                samples[start + i] +=
                    0.9 * (std::f32::consts::TAU * 70.0 * t).sin() * (-t * 30.0).exp();
            }
        }
        let guessed = find_rhythm(&samples).unwrap().bpm_x100;
        assert!(guessed.abs_diff(7200) > 1000, "{guessed}");
        let order = |bpm, peak_ms| Expected { bpm, peak_ms };
        let found = expected_rhythm(&samples, order(Some(73), None)).unwrap();
        assert!(found.bpm_x100.abs_diff(7200) < 60, "{}", found.bpm_x100);
        // A tempo that nobody plays is not believed.
        let other = expected_rhythm(&samples, order(Some(91), None)).unwrap();
        assert_eq!(other.bpm_x100, guessed);

        // Two lifts: the louder one at beat 64, the ordered one at beat 32.
        let mut samples = drums(120.0, 60.0, 32);
        for (v, more) in samples.iter_mut().zip(drums(120.0, 60.0, 64)) {
            *v += more * 2.0;
        }
        let beat = |r: &Rhythm| (r.peak_ms as f32 / 500.0).round() as u32;
        assert_eq!(beat(&find_rhythm(&samples).unwrap()), 64);
        let near = expected_rhythm(&samples, order(None, Some(15_700))).unwrap();
        assert_eq!(beat(&near), 32);
        assert!(near.beats_ms.contains(&near.peak_ms));
        // Nothing opens up there, so it is looked for everywhere.
        let wrong = expected_rhythm(&samples, order(None, Some(45_000))).unwrap();
        assert_eq!(beat(&wrong), 64);
    }

    #[test]
    fn holes_in_the_music_are_noticed() {
        let mut samples = drums(100.0, 20.0, 0);
        assert_eq!(silent_parts(&samples), []);
        let rate = BEAT_SAMPLE_RATE as usize;
        samples[4 * rate..7 * rate]
            .iter_mut()
            .for_each(|v| *v *= 0.02);
        // A breath is fine, and so is an end that fades away.
        samples[10 * rate..11 * rate]
            .iter_mut()
            .for_each(|v| *v = 0.0);
        samples[16 * rate..].iter_mut().for_each(|v| *v = 0.0);
        assert_eq!(silent_parts(&samples), [(4000, 7000)]);
        assert_eq!(silent_parts(&[]), []);
    }

    #[test]
    fn silence_and_scraps_have_no_rhythm() {
        assert_eq!(find_rhythm(&vec![0.0; 22_050 * 20]), None);
        assert_eq!(find_rhythm(&drums(120.0, 2.0, 99)), None);
        assert_eq!(find_rhythm(&[]), None);
    }
}
