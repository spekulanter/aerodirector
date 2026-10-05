//! Property tests for exact frame/sample/source time conversions.

mod common;

use std::cmp::Ordering;

use aero_core::time::{
    FLICKS_PER_SECOND, MAX_SEQUENCE_FLICKS, Rational32, SampleRate, SeqRange, SeqTime, SrcTime,
    seq_to_ticks_exact,
};
use common::{CASES, rates};
use proptest::prelude::*;

fn sample_rates() -> impl Strategy<Value = SampleRate> {
    prop::sample::select(SampleRate::ALL.to_vec())
}

fn seq_time() -> impl Strategy<Value = SeqTime> {
    (-MAX_SEQUENCE_FLICKS..=MAX_SEQUENCE_FLICKS).prop_map(SeqTime)
}

/// Frame indices within ±24 h at the fastest rate.
const MAX_FRAMES: i64 = 24 * 3600 * 240;

proptest! {
    #![proptest_config(ProptestConfig::with_cases(CASES))]

    #[test]
    fn frame_round_trip(rate in rates(), k in -MAX_FRAMES..=MAX_FRAMES) {
        let t = rate.frame_to_seq(k).unwrap();
        prop_assert!(rate.is_aligned(t));
        prop_assert_eq!(rate.seq_to_frame_exact(t), Some(k));
        prop_assert_eq!(rate.seq_to_frame_floor(t), k);
        prop_assert_eq!(rate.seq_to_frame_ceil(t), k);
    }

    /// Any instant lies in exactly one half-open frame interval.
    #[test]
    fn frame_floor_is_half_open_containment(rate in rates(), t in seq_time()) {
        let k = rate.seq_to_frame_floor(t);
        let range = SeqRange::new(rate.frame_to_seq(k).unwrap(), rate.frame_to_seq(k + 1).unwrap());
        prop_assert!(range.contains(t));
        let c = rate.seq_to_frame_ceil(t);
        prop_assert_eq!(c == k, rate.is_aligned(t));
        prop_assert!(c == k || c == k + 1);
    }

    #[test]
    fn sample_round_trip(sr in sample_rates(), n in -(96_000 * 86_400i64)..=(96_000 * 86_400i64)) {
        let t = sr.sample_to_seq(n).unwrap();
        prop_assert_eq!(sr.seq_to_sample_exact(t), Some(n));
        prop_assert_eq!(sr.seq_to_sample_ceil(t), n);
        prop_assert_eq!(sr.seq_to_sample_floor(t), n);
    }

    /// `ceil` is the first sample at or after t; `floor` the last at or before.
    #[test]
    fn sample_ceil_floor_bracket(sr in sample_rates(), t in seq_time()) {
        let c = sr.seq_to_sample_ceil(t);
        let f = sr.seq_to_sample_floor(t);
        prop_assert!(sr.sample_to_seq(f).unwrap() <= t);
        prop_assert!(t < sr.sample_to_seq(f + 1).unwrap());
        prop_assert!(sr.sample_to_seq(c).unwrap() >= t);
        prop_assert!(sr.sample_to_seq(c - 1).unwrap() < t);
    }

    /// Per-frame sample counts derive from absolute endpoints: any run of
    /// frames sums to the count of its whole span, and each frame's count is
    /// floor or ceil of the exact samples-per-frame ratio.
    #[test]
    fn per_frame_samples_sum_to_span(
        rate in rates(),
        sr in sample_rates(),
        k0 in 0..(MAX_FRAMES / 4),
        n in 1..400i64,
    ) {
        let total: i64 = (k0..k0 + n).map(|k| sr.samples_in_frame(rate, k).unwrap()).sum();
        let span = SeqRange::new(rate.frame_to_seq(k0).unwrap(), rate.frame_to_seq(k0 + n).unwrap());
        prop_assert_eq!(total, sr.samples_in(span));
        // samples per frame = frame_flicks / sample_flicks
        let (fl, sf) = (rate.frame_flicks(), sr.sample_flicks());
        let lo = fl / sf;
        let hi = lo + i64::from(fl % sf != 0);
        for k in k0..k0 + n.min(20) {
            let c = sr.samples_in_frame(rate, k).unwrap();
            prop_assert!(c == lo || c == hi, "frame {} has {} samples, expected {}..={}", k, c, lo, hi);
        }
    }

    /// Exact source conversion: when representable, converting back gives the
    /// same instant; otherwise no integral tick count matches.
    #[test]
    fn seq_to_ticks_is_exact(
        t in -(3600 * FLICKS_PER_SECOND)..=(3600 * FLICKS_PER_SECOND),
        den in prop::sample::select(vec![1_000, 24_000, 25, 30_000, 44_100, 48_000, 60_000, 90_000, 1_000_000]),
        num in prop::sample::select(vec![1, 1001]),
    ) {
        let tb = Rational32::new(num, den);
        let zero = SrcTime::new(0, tb);
        match seq_to_ticks_exact(SeqTime(t), tb) {
            Some(ticks) => {
                let src = SrcTime::new(ticks, tb);
                prop_assert_eq!(zero.cmp_exact_plus_seq(SeqTime(t), src), Ordering::Equal);
            }
            None => {
                // t lies strictly between two adjacent tick instants.
                let numer = i128::from(t) * i128::from(den);
                let denom = i128::from(num) * i128::from(FLICKS_PER_SECOND);
                let below = i64::try_from(numer.div_euclid(denom)).unwrap();
                prop_assert_eq!(zero.cmp_exact_plus_seq(SeqTime(t), SrcTime::new(below, tb)), Ordering::Greater);
                prop_assert_eq!(zero.cmp_exact_plus_seq(SeqTime(t), SrcTime::new(below + 1, tb)), Ordering::Less);
            }
        }
    }

    /// Cross-time-base comparison agrees with comparison in a common base.
    #[test]
    fn src_cmp_matches_common_base(a in -1_000_000_000i64..1_000_000_000, b in -1_000_000_000i64..1_000_000_000) {
        let x = SrcTime::new(a, Rational32::new(1, 90_000));
        let y = SrcTime::new(b, Rational32::new(1001, 30_000));
        // common base 1/90000: 1001/30000 = 3003/90000
        prop_assert_eq!(x.cmp_exact(y), a.cmp(&(b * 3003)));
    }
}
