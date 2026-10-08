//! Exact time (ADR 0003, PROJECT_FORMAT "Exact time model").
//!
//! * Sequence time is integer **flicks** (`SeqTime`), 705,600,000 per second.
//!   Every supported frame rate and audio sample rate has an integral number
//!   of flicks per frame/sample, so frame and sample indices convert exactly.
//! * Source time is native rational PTS (`SrcTime`): integer ticks in the
//!   stream's own `time_base`. It is never rounded to flicks; comparisons use
//!   overflow-safe rational comparisons.
//! * Ranges are half-open `[start, end)`.
//!
//! No floating point is used anywhere (enforced by `clippy::float_arithmetic`).

use std::cmp::Ordering;
use std::fmt;

use serde::{Deserialize, Serialize};

/// Flicks per second (1 flick = 1/705,600,000 s).
pub const FLICKS_PER_SECOND: i64 = 705_600_000;

/// Maximum sequence length: 24 hours. Keeps flick values below 2^53 so they
/// serialize as exact JSON numbers.
pub const MAX_SEQUENCE_FLICKS: i64 = 24 * 60 * 60 * FLICKS_PER_SECOND;
const _: () = assert!(MAX_SEQUENCE_FLICKS < (1 << 53));

/// A position or duration on the sequence timeline, in flicks.
#[derive(
    Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
#[serde(transparent)]
pub struct SeqTime(pub i64);

#[cfg(feature = "specta")]
impl specta::Type for SeqTime {
    fn inline(
        map: &mut specta::TypeCollection,
        generics: specta::Generics,
    ) -> specta::datatype::DataType {
        <f64 as specta::Type>::inline(map, generics)
    }
}

impl SeqTime {
    pub const ZERO: SeqTime = SeqTime(0);

    pub const fn from_flicks(flicks: i64) -> Self {
        SeqTime(flicks)
    }

    pub const fn flicks(self) -> i64 {
        self.0
    }

    pub fn checked_add(self, rhs: SeqTime) -> Option<SeqTime> {
        self.0.checked_add(rhs.0).map(SeqTime)
    }

    pub fn checked_sub(self, rhs: SeqTime) -> Option<SeqTime> {
        self.0.checked_sub(rhs.0).map(SeqTime)
    }

    pub fn checked_neg(self) -> Option<SeqTime> {
        self.0.checked_neg().map(SeqTime)
    }

    /// True when the value lies on the lattice of `step` flicks.
    pub fn is_multiple_of(self, step: i64) -> bool {
        self.0.rem_euclid(step) == 0
    }
}

impl fmt::Display for SeqTime {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}fl", self.0)
    }
}

/// Half-open sequence range `[start, end)`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct SeqRange {
    pub start: SeqTime,
    pub end: SeqTime,
}

impl SeqRange {
    pub const fn new(start: SeqTime, end: SeqTime) -> Self {
        SeqRange { start, end }
    }

    /// `[start, start + duration)`, or `None` on overflow.
    pub fn from_start_duration(start: SeqTime, duration: SeqTime) -> Option<Self> {
        Some(SeqRange::new(start, start.checked_add(duration)?))
    }

    /// `end - start`, or `None` on overflow (e.g. untrusted extreme ranges).
    pub fn checked_duration(self) -> Option<SeqTime> {
        self.end.checked_sub(self.start)
    }

    /// `end - start` for ranges already known to be in bounds; saturates
    /// instead of overflowing on untrusted input.
    pub fn saturating_duration(self) -> SeqTime {
        SeqTime(self.end.0.saturating_sub(self.start.0))
    }

    pub fn is_empty(self) -> bool {
        self.end <= self.start
    }

    /// Half-open containment: `start <= t < end`.
    pub fn contains(self, t: SeqTime) -> bool {
        self.start <= t && t < self.end
    }

    /// Two half-open ranges overlap iff each starts before the other ends.
    /// Touching ranges (`a.end == b.start`) do not overlap.
    pub fn overlaps(self, other: SeqRange) -> bool {
        self.start < other.end && other.start < self.end
    }

    pub fn checked_shift(self, delta: SeqTime) -> Option<SeqRange> {
        Some(SeqRange::new(
            self.start.checked_add(delta)?,
            self.end.checked_add(delta)?,
        ))
    }
}

/// A positive rational number `num / den`, used for stream time bases.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct Rational32 {
    pub num: i32,
    pub den: i32,
}

impl Rational32 {
    pub const fn new(num: i32, den: i32) -> Self {
        Rational32 { num, den }
    }

    /// A valid time base is strictly positive.
    pub fn is_valid_time_base(self) -> bool {
        self.num > 0 && self.den > 0
    }
}

impl fmt::Display for Rational32 {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}/{}", self.num, self.den)
    }
}

/// A native source timestamp: `ticks * time_base` seconds.
///
/// Ticks may exceed 2^53, so they serialize as a decimal string.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct SrcTime {
    #[serde(with = "i64_as_string")]
    #[cfg_attr(feature = "specta", specta(type = String))]
    pub ticks: i64,
    pub time_base: Rational32,
}

impl SrcTime {
    pub const fn new(ticks: i64, time_base: Rational32) -> Self {
        SrcTime { ticks, time_base }
    }

    /// Exact comparison across arbitrary time bases. `None` if either time
    /// base is not strictly positive.
    pub fn cmp_exact(self, other: SrcTime) -> Option<Ordering> {
        if !(self.time_base.is_valid_time_base() && other.time_base.is_valid_time_base()) {
            return None;
        }
        // |ticks * num| < 2^63 * 2^31 = 2^94: fits i128.
        Some(cmp_fractions(
            i128::from(self.ticks) * i128::from(self.time_base.num),
            i128::from(self.time_base.den),
            i128::from(other.ticks) * i128::from(other.time_base.num),
            i128::from(other.time_base.den),
        ))
    }

    /// Advance by a sequence duration (speed 1). Returns `None` when the
    /// result is not an integral number of ticks in this time base or on
    /// overflow: source selection never rounds.
    pub fn checked_add_seq(self, delta: SeqTime) -> Option<SrcTime> {
        let ticks = seq_to_ticks_exact(delta, self.time_base)?;
        Some(SrcTime::new(self.ticks.checked_add(ticks)?, self.time_base))
    }

    /// Exact comparison of `self + delta` (speed 1) against `other`, without
    /// requiring `delta` to be representable in ticks. `None` if either time
    /// base is not strictly positive.
    pub fn cmp_exact_plus_seq(self, delta: SeqTime, other: SrcTime) -> Option<Ordering> {
        if !(self.time_base.is_valid_time_base() && other.time_base.is_valid_time_base()) {
            return None;
        }
        let f = i128::from(FLICKS_PER_SECOND);
        let (n1, d1) = (
            i128::from(self.time_base.num),
            i128::from(self.time_base.den),
        );
        // self + delta = (t1*n1*F + delta*d1) / (d1*F). Bounds, with |t|,|delta|
        // <= 2^63, n,d < 2^31 and F < 2^30: |t1*n1*F| < 2^124 and
        // |delta*d1| < 2^94, so the numerator is < 2^125; d1*F < 2^61. No
        // product of the two sides is ever formed (see `cmp_fractions`).
        let lhs_num = i128::from(self.ticks) * n1 * f + i128::from(delta.0) * d1;
        Some(cmp_fractions(
            lhs_num,
            d1 * f,
            i128::from(other.ticks) * i128::from(other.time_base.num),
            i128::from(other.time_base.den),
        ))
    }
}

/// Exactly compare `a_num / a_den` with `b_num / b_den` (dens > 0) without
/// cross-multiplying, so it cannot overflow for any i128 inputs. Uses the
/// continued-fraction descent: compare integer parts, then the reciprocals of
/// the fractional parts (with the order reversed). Every intermediate value is
/// bounded by the inputs' magnitudes; it terminates like Euclid's algorithm.
pub fn cmp_fractions(a_num: i128, a_den: i128, b_num: i128, b_den: i128) -> Ordering {
    assert!(
        a_den > 0 && b_den > 0,
        "cmp_fractions needs positive denominators"
    );
    let (mut an, mut ad, mut bn, mut bd) = (a_num, a_den, b_num, b_den);
    let mut flipped = false;
    loop {
        let (aq, ar) = (an.div_euclid(ad), an.rem_euclid(ad));
        let (bq, br) = (bn.div_euclid(bd), bn.rem_euclid(bd));
        let ord = match aq.cmp(&bq) {
            Ordering::Equal => match (ar == 0, br == 0) {
                (true, true) => Ordering::Equal,
                (true, false) => Ordering::Less,
                (false, true) => Ordering::Greater,
                (false, false) => {
                    // ar/ad vs br/bd  <=>  bd/br vs ad/ar  (all positive)
                    (an, ad, bn, bd) = (ad, ar, bd, br);
                    flipped = !flipped;
                    continue;
                }
            },
            other => other,
        };
        return if flipped { ord.reverse() } else { ord };
    }
}

/// Convert a sequence duration to ticks of `time_base`, only if exact.
pub fn seq_to_ticks_exact(delta: SeqTime, time_base: Rational32) -> Option<i64> {
    if !time_base.is_valid_time_base() {
        return None;
    }
    // ticks = delta / F / (num / den) = delta * den / (num * F)
    let numer = i128::from(delta.0) * i128::from(time_base.den);
    let denom = i128::from(time_base.num) * i128::from(FLICKS_PER_SECOND);
    if numer % denom != 0 {
        return None;
    }
    i64::try_from(numer / denom).ok()
}

/// Supported sequence frame rates, all exact rationals (PROJECT_FORMAT).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum FrameRate {
    #[serde(rename = "24000/1001")]
    Fps23_976,
    #[serde(rename = "24/1")]
    Fps24,
    #[serde(rename = "25/1")]
    Fps25,
    #[serde(rename = "30000/1001")]
    Fps29_97,
    #[serde(rename = "30/1")]
    Fps30,
    #[serde(rename = "48/1")]
    Fps48,
    #[serde(rename = "50/1")]
    Fps50,
    #[serde(rename = "60000/1001")]
    Fps59_94,
    #[serde(rename = "60/1")]
    Fps60,
    #[serde(rename = "100/1")]
    Fps100,
    #[serde(rename = "120000/1001")]
    Fps119_88,
    #[serde(rename = "120/1")]
    Fps120,
    #[serde(rename = "240/1")]
    Fps240,
}

impl FrameRate {
    pub const ALL: [FrameRate; 13] = [
        FrameRate::Fps23_976,
        FrameRate::Fps24,
        FrameRate::Fps25,
        FrameRate::Fps29_97,
        FrameRate::Fps30,
        FrameRate::Fps48,
        FrameRate::Fps50,
        FrameRate::Fps59_94,
        FrameRate::Fps60,
        FrameRate::Fps100,
        FrameRate::Fps119_88,
        FrameRate::Fps120,
        FrameRate::Fps240,
    ];

    /// Frames per second as `(num, den)`.
    pub const fn fps(self) -> (i64, i64) {
        match self {
            FrameRate::Fps23_976 => (24_000, 1001),
            FrameRate::Fps24 => (24, 1),
            FrameRate::Fps25 => (25, 1),
            FrameRate::Fps29_97 => (30_000, 1001),
            FrameRate::Fps30 => (30, 1),
            FrameRate::Fps48 => (48, 1),
            FrameRate::Fps50 => (50, 1),
            FrameRate::Fps59_94 => (60_000, 1001),
            FrameRate::Fps60 => (60, 1),
            FrameRate::Fps100 => (100, 1),
            FrameRate::Fps119_88 => (120_000, 1001),
            FrameRate::Fps120 => (120, 1),
            FrameRate::Fps240 => (240, 1),
        }
    }

    /// Exact duration of one frame in flicks (`F * den / num`; integral for
    /// every supported rate, checked by unit test).
    pub const fn frame_flicks(self) -> i64 {
        let (num, den) = self.fps();
        FLICKS_PER_SECOND * den / num
    }

    /// Start of frame `k`.
    pub fn frame_to_seq(self, k: i64) -> Option<SeqTime> {
        k.checked_mul(self.frame_flicks()).map(SeqTime)
    }

    /// Index of the frame containing `t` (half-open: `start(k) <= t < start(k+1)`).
    pub fn seq_to_frame_floor(self, t: SeqTime) -> i64 {
        t.0.div_euclid(self.frame_flicks())
    }

    /// Index of the first frame starting at or after `t`.
    pub fn seq_to_frame_ceil(self, t: SeqTime) -> i64 {
        let f = self.frame_flicks();
        let q = t.0.div_euclid(f);
        if t.0.rem_euclid(f) == 0 { q } else { q + 1 }
    }

    /// Frame index when `t` is exactly a frame boundary.
    pub fn seq_to_frame_exact(self, t: SeqTime) -> Option<i64> {
        self.is_aligned(t)
            .then(|| t.0.div_euclid(self.frame_flicks()))
    }

    pub fn is_aligned(self, t: SeqTime) -> bool {
        t.is_multiple_of(self.frame_flicks())
    }
}

/// Supported audio sample rates. Each sample is an integral number of flicks.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum SampleRate {
    #[serde(rename = "44100")]
    Hz44100,
    #[serde(rename = "48000")]
    Hz48000,
    #[serde(rename = "96000")]
    Hz96000,
}

impl SampleRate {
    pub const ALL: [SampleRate; 3] = [
        SampleRate::Hz44100,
        SampleRate::Hz48000,
        SampleRate::Hz96000,
    ];

    pub const fn hz(self) -> i64 {
        match self {
            SampleRate::Hz44100 => 44_100,
            SampleRate::Hz48000 => 48_000,
            SampleRate::Hz96000 => 96_000,
        }
    }

    /// Flicks per sample: 16,000 / 14,700 / 7,350.
    pub const fn sample_flicks(self) -> i64 {
        FLICKS_PER_SECOND / self.hz()
    }

    /// Instant of sample `n`.
    pub fn sample_to_seq(self, n: i64) -> Option<SeqTime> {
        n.checked_mul(self.sample_flicks()).map(SeqTime)
    }

    /// Absolute sample index `n = ceil(t / sample_flicks)` (VIDEO_ENGINE A-2):
    /// the first sample whose instant is at or after `t`.
    pub fn seq_to_sample_ceil(self, t: SeqTime) -> i64 {
        let s = self.sample_flicks();
        let q = t.0.div_euclid(s);
        if t.0.rem_euclid(s) == 0 { q } else { q + 1 }
    }

    /// Index of the last sample at or before `t`.
    pub fn seq_to_sample_floor(self, t: SeqTime) -> i64 {
        t.0.div_euclid(self.sample_flicks())
    }

    pub fn seq_to_sample_exact(self, t: SeqTime) -> Option<i64> {
        self.is_aligned(t)
            .then(|| t.0.div_euclid(self.sample_flicks()))
    }

    pub fn is_aligned(self, t: SeqTime) -> bool {
        t.is_multiple_of(self.sample_flicks())
    }

    /// Number of sample instants inside the half-open range, derived from the
    /// absolute endpoints (never from rounded samples-per-frame).
    pub fn samples_in(self, range: SeqRange) -> i64 {
        self.seq_to_sample_ceil(range.end) - self.seq_to_sample_ceil(range.start)
    }

    /// Samples belonging to output frame `k` at `rate`. At 29.97 fps / 48 kHz
    /// from k = 0: 1602, 1602, 1601, 1602, 1601 (8008 per five frames).
    pub fn samples_in_frame(self, rate: FrameRate, k: i64) -> Option<i64> {
        let range = SeqRange::new(rate.frame_to_seq(k)?, rate.frame_to_seq(k.checked_add(1)?)?);
        Some(self.samples_in(range))
    }
}

/// Serialize an i64 as a decimal string (values may exceed 2^53).
pub(crate) mod i64_as_string {
    use serde::{Deserialize, Deserializer, Serializer, de::Error};

    pub fn serialize<S: Serializer>(v: &i64, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(v)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<i64, D::Error> {
        let s = String::deserialize(d)?;
        // Canonical form only: no '+', no leading zeros, no "-0".
        let canonical = s == "0"
            || (!s.starts_with('+')
                && !s.starts_with('0')
                && !s.starts_with("-0")
                && !s.is_empty());
        if !canonical {
            return Err(D::Error::custom("non-canonical integer string"));
        }
        s.parse::<i64>().map_err(D::Error::custom)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_frame_rate_has_integral_flicks() {
        for rate in FrameRate::ALL {
            let (num, den) = rate.fps();
            assert_eq!(
                (FLICKS_PER_SECOND * den) % num,
                0,
                "{rate:?} frame is not integral flicks"
            );
            assert_eq!(rate.frame_flicks() * num, FLICKS_PER_SECOND * den);
        }
        assert_eq!(FrameRate::Fps29_97.frame_flicks(), 23_543_520);
        assert_eq!(FrameRate::Fps23_976.frame_flicks(), 29_429_400);
        assert_eq!(FrameRate::Fps25.frame_flicks(), 28_224_000);
        assert_eq!(FrameRate::Fps59_94.frame_flicks(), 11_771_760);
        assert_eq!(FrameRate::Fps120.frame_flicks(), 5_880_000);
    }

    #[test]
    fn every_sample_rate_has_integral_flicks() {
        assert_eq!(SampleRate::Hz44100.sample_flicks(), 16_000);
        assert_eq!(SampleRate::Hz48000.sample_flicks(), 14_700);
        assert_eq!(SampleRate::Hz96000.sample_flicks(), 7_350);
        for sr in SampleRate::ALL {
            assert_eq!(sr.sample_flicks() * sr.hz(), FLICKS_PER_SECOND);
        }
    }

    #[test]
    fn one_second_of_frames_is_exact() {
        // 30000/1001 fps: 30000 frames take exactly 1001 seconds.
        assert_eq!(
            FrameRate::Fps29_97.frame_to_seq(30_000),
            Some(SeqTime(1001 * FLICKS_PER_SECOND))
        );
        assert_eq!(
            FrameRate::Fps25.frame_to_seq(25),
            Some(SeqTime(FLICKS_PER_SECOND))
        );
        for rate in FrameRate::ALL {
            let (num, den) = rate.fps();
            assert_eq!(
                rate.frame_to_seq(num),
                Some(SeqTime(den * FLICKS_PER_SECOND))
            );
        }
    }

    #[test]
    fn ntsc_48k_sample_pattern_is_8008_per_five_frames() {
        let counts: Vec<i64> = (0..10)
            .map(|k| {
                SampleRate::Hz48000
                    .samples_in_frame(FrameRate::Fps29_97, k)
                    .unwrap()
            })
            .collect();
        assert_eq!(
            counts,
            [1602, 1602, 1601, 1602, 1601, 1602, 1602, 1601, 1602, 1601]
        );
        assert_eq!(counts[..5].iter().sum::<i64>(), 8008);
        // Absolute, never accumulated: one hour of frames.
        let frames = 30_000 * 3600 / 1001; // whole frames in ~1 h
        let total: i64 = (0..frames)
            .map(|k| {
                SampleRate::Hz48000
                    .samples_in_frame(FrameRate::Fps29_97, k)
                    .unwrap()
            })
            .sum();
        let end = FrameRate::Fps29_97.frame_to_seq(frames).unwrap();
        assert_eq!(total, SampleRate::Hz48000.seq_to_sample_ceil(end));
    }

    #[test]
    fn other_rate_pairs_sum_exactly() {
        // 59.94 @ 48k: 800.8 samples/frame → 4004 per 5 frames.
        let s: i64 = (0..5)
            .map(|k| {
                SampleRate::Hz48000
                    .samples_in_frame(FrameRate::Fps59_94, k)
                    .unwrap()
            })
            .sum();
        assert_eq!(s, 4004);
        // 29.97 @ 44.1k: 1471.47 samples/frame → 147147 per 100 frames.
        let s: i64 = (0..100)
            .map(|k| {
                SampleRate::Hz44100
                    .samples_in_frame(FrameRate::Fps29_97, k)
                    .unwrap()
            })
            .sum();
        assert_eq!(s, 147_147);
        // 25 @ 96k: exactly 3840 per frame.
        for k in 0..50 {
            assert_eq!(
                SampleRate::Hz96000.samples_in_frame(FrameRate::Fps25, k),
                Some(3840)
            );
        }
    }

    #[test]
    fn frame_boundaries_are_half_open() {
        let r = FrameRate::Fps29_97;
        let f = r.frame_flicks();
        assert_eq!(r.seq_to_frame_floor(SeqTime(0)), 0);
        assert_eq!(r.seq_to_frame_floor(SeqTime(f - 1)), 0);
        assert_eq!(r.seq_to_frame_floor(SeqTime(f)), 1);
        assert_eq!(r.seq_to_frame_floor(SeqTime(-1)), -1);
        assert_eq!(r.seq_to_frame_ceil(SeqTime(1)), 1);
        assert_eq!(r.seq_to_frame_ceil(SeqTime(f)), 1);
        assert_eq!(r.seq_to_frame_exact(SeqTime(f + 1)), None);
        assert_eq!(r.seq_to_frame_exact(SeqTime(2 * f)), Some(2));
        let range = SeqRange::new(SeqTime(0), SeqTime(f));
        assert!(range.contains(SeqTime(0)));
        assert!(!range.contains(SeqTime(f)));
        assert!(!range.overlaps(SeqRange::new(SeqTime(f), SeqTime(2 * f))));
        assert!(range.overlaps(SeqRange::new(SeqTime(f - 1), SeqTime(2 * f))));
    }

    #[test]
    fn sample_index_uses_ceiling() {
        let sr = SampleRate::Hz48000;
        assert_eq!(sr.seq_to_sample_ceil(SeqTime(0)), 0);
        assert_eq!(sr.seq_to_sample_ceil(SeqTime(1)), 1);
        assert_eq!(sr.seq_to_sample_ceil(SeqTime(14_700)), 1);
        assert_eq!(sr.seq_to_sample_ceil(SeqTime(14_701)), 2);
        assert_eq!(sr.seq_to_sample_floor(SeqTime(14_699)), 0);
        assert_eq!(sr.seq_to_sample_exact(SeqTime(29_400)), Some(2));
        assert_eq!(sr.seq_to_sample_exact(SeqTime(29_401)), None);
        assert_eq!(sr.seq_to_sample_ceil(SeqTime(-1)), 0);
    }

    #[test]
    fn src_time_compares_across_time_bases() {
        let a = SrcTime::new(90_000, Rational32::new(1, 90_000)); // 1 s
        let b = SrcTime::new(1_000, Rational32::new(1, 1_000)); // 1 s
        let c = SrcTime::new(1_001, Rational32::new(1, 1_000));
        assert_eq!(a.cmp_exact(b), Some(Ordering::Equal));
        assert_eq!(a.cmp_exact(c), Some(Ordering::Less));
        let big = SrcTime::new(i64::MAX, Rational32::new(i32::MAX, 1));
        let small = SrcTime::new(i64::MIN, Rational32::new(i32::MAX, 1));
        assert_eq!(big.cmp_exact(small), Some(Ordering::Greater));
    }

    /// R1 regression: ticks = i64::MAX in a 1001/2e9 time base needs ~134
    /// bits when cross-multiplied with flicks; the comparison must not overflow.
    #[test]
    fn extreme_plus_seq_comparison_does_not_overflow() {
        let tb = Rational32::new(1001, 2_000_000_000);
        let max = SrcTime::new(i64::MAX, tb);
        assert_eq!(
            max.cmp_exact_plus_seq(SeqTime::ZERO, max),
            Some(Ordering::Equal)
        );
        assert_eq!(
            max.cmp_exact_plus_seq(SeqTime(1), max),
            Some(Ordering::Greater)
        );
        assert_eq!(
            max.cmp_exact_plus_seq(SeqTime(-1), max),
            Some(Ordering::Less)
        );
        assert_eq!(
            max.cmp_exact_plus_seq(SeqTime(i64::MIN), max),
            Some(Ordering::Less)
        );
        let min = SrcTime::new(i64::MIN, Rational32::new(i32::MAX, 1));
        let other = SrcTime::new(i64::MAX, Rational32::new(i32::MAX, 1));
        assert_eq!(
            min.cmp_exact_plus_seq(SeqTime(i64::MAX), other),
            Some(Ordering::Less)
        );
        assert_eq!(
            other.cmp_exact_plus_seq(SeqTime(i64::MAX), other),
            Some(Ordering::Greater)
        );
        // Fractions closer than 1/(d1*d2) apart still order correctly.
        assert_eq!(
            cmp_fractions(i128::MAX, i128::MAX - 1, i128::MAX - 1, i128::MAX - 2),
            Ordering::Less
        );
        assert_eq!(cmp_fractions(i128::MIN, 1, i128::MIN, 1), Ordering::Equal);
        // Invalid time bases are never compared.
        let zero_den = SrcTime::new(0, Rational32::new(1, 0));
        assert_eq!(zero_den.cmp_exact(zero_den), None);
        assert_eq!(zero_den.cmp_exact_plus_seq(SeqTime(1), zero_den), None);
    }

    #[test]
    fn seq_to_ticks_is_exact_or_none() {
        let tb90k = Rational32::new(1, 90_000);
        let frame = SeqTime(FrameRate::Fps29_97.frame_flicks());
        assert_eq!(seq_to_ticks_exact(frame, tb90k), Some(3003));
        assert_eq!(
            seq_to_ticks_exact(frame, Rational32::new(1, 30_000)),
            Some(1001)
        );
        // 1001/30000 s is 33.366... ms: not representable in a 1/1000 base.
        assert_eq!(seq_to_ticks_exact(frame, Rational32::new(1, 1_000)), None);
        assert_eq!(
            seq_to_ticks_exact(SeqTime(-14_700), Rational32::new(1, 48_000)),
            Some(-1)
        );
        let a = SrcTime::new(10, Rational32::new(1, 1_000));
        let end = SrcTime::new(43, Rational32::new(1, 1_000));
        // 10 ms + 33.366 ms = 43.366 ms > 43 ms
        assert_eq!(a.cmp_exact_plus_seq(frame, end), Some(Ordering::Greater));
        let end = SrcTime::new(44, Rational32::new(1, 1_000));
        assert_eq!(a.cmp_exact_plus_seq(frame, end), Some(Ordering::Less));
    }

    #[test]
    fn src_ticks_serialize_as_canonical_strings() {
        let t = SrcTime::new(9_007_199_254_740_993, Rational32::new(1, 90_000));
        let json = serde_json::to_string(&t).unwrap();
        assert_eq!(
            json,
            r#"{"ticks":"9007199254740993","time_base":{"num":1,"den":90000}}"#
        );
        assert_eq!(serde_json::from_str::<SrcTime>(&json).unwrap(), t);
        for bad in ["\"01\"", "\"+1\"", "\"-0\"", "\"\"", "1"] {
            let json = format!(r#"{{"ticks":{bad},"time_base":{{"num":1,"den":1}}}}"#);
            assert!(serde_json::from_str::<SrcTime>(&json).is_err(), "{bad}");
        }
        let json = serde_json::to_string(&FrameRate::Fps29_97).unwrap();
        assert_eq!(json, "\"30000/1001\"");
    }
}
