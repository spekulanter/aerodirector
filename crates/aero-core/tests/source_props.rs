//! Independent arbitrary-precision oracle for the speed-1 source map.
mod common;

use aero_core::source::{ExactTime, SourceMap, SourceMapError, SrcRange, select_source_frame};
use aero_core::time::{FLICKS_PER_SECOND, Rational32, SeqTime, SrcTime};
use common::big::{Big, big};
use proptest::prelude::*;
use std::cmp::Ordering;

// Compute seconds as unreduced arbitrary-precision fractions. No production
// map, comparison, normalization or containment helpers are used by the oracle.
fn oracle(map: SourceMap, local: SeqTime) -> (Big, Big) {
    let tb = map.anchor.time_base;
    let den = big(tb.den)
        .mul(&big(map.offset.den))
        .mul(&big(FLICKS_PER_SECOND));
    let num = big(map.anchor.ticks)
        .mul(&big(tb.num))
        .mul(&big(map.offset.den))
        .mul(&big(FLICKS_PER_SECOND))
        .add(
            &big(map.offset.num)
                .mul(&big(tb.den))
                .mul(&big(FLICKS_PER_SECOND)),
        )
        .add(
            &big(local.flicks())
                .mul(&big(tb.den))
                .mul(&big(map.offset.den)),
        );
    (num, den)
}

fn oracle_cmp_native(map: SourceMap, local: SeqTime, endpoint: SrcTime) -> Ordering {
    let (n, d) = oracle(map, local);
    n.mul(&big(endpoint.time_base.den)).cmp(
        &big(endpoint.ticks)
            .mul(&big(endpoint.time_base.num))
            .mul(&d),
    )
}

fn bases() -> impl Strategy<Value = Rational32> {
    prop::sample::select(vec![
        Rational32::new(1, 1000),
        Rational32::new(1, 90000),
        Rational32::new(1, 1_000_000_000),
        Rational32::new(1001, 60000),
    ])
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(common::CASES))]

    #[test]
    fn mapped_time_matches_independent_oracle(
        ticks in common::edge_i64(), tb in bases(),
        shift in common::edge_i64(), local in common::edge_i64(),
    ) {
        let map = SourceMap::new(SrcTime::new(ticks,tb)).shifted(SeqTime(shift)).unwrap();
        let actual = map.mapped_time(SeqTime(local)).unwrap();
        let (n,d) = oracle(map,SeqTime(local));
        prop_assert_eq!(big(actual.num).mul(&d),n.mul(&big(actual.den)));
    }

    #[test]
    fn containment_matches_independent_oracle(
        ticks in common::edge_i64(), tb in bases(), shift in common::edge_i64(),
        local in common::edge_i64(), a in common::edge_i64(), b in common::edge_i64(),
    ) {
        let map = SourceMap::new(SrcTime::new(ticks,tb)).shifted(SeqTime(shift)).unwrap();
        let range = SrcRange { start: SrcTime::new(a.min(b),tb), end: SrcTime::new(a.max(b),tb) };
        let want = oracle_cmp_native(map,SeqTime(local),range.start) != Ordering::Less
            && oracle_cmp_native(map,SeqTime(local),range.end) == Ordering::Less;
        prop_assert_eq!(range.contains(map,SeqTime(local)).unwrap(),want);
        let duration = SeqTime(local.saturating_abs());
        let want_range = oracle_cmp_native(map,SeqTime::ZERO,range.start) != Ordering::Less
            && oracle_cmp_native(map,duration,range.end) != Ordering::Greater;
        prop_assert_eq!(range.contains_mapped_range(map,duration).unwrap(),want_range);
    }

    #[test]
    fn comparison_handles_full_i128_without_cross_product_overflow(
        a in any::<i128>(), b in 1..=i128::MAX,
        c in any::<i128>(), d in 1..=i128::MAX,
    ) {
        let x = ExactTime::new(a,b).unwrap();
        let y = ExactTime::new(c,d).unwrap();
        prop_assert_eq!(x.cmp_exact(y).unwrap(),big(a).mul(&big(d)).cmp(&big(c).mul(&big(b))));
    }

    #[test]
    fn vfr_selection_matches_independent_oracle(
        tb in bases(), ticks in -10_000i64..10_000, shift in -1_000_000_000i64..1_000_000_000,
        gaps in prop::collection::vec(1i64..3000,1..20),
    ) {
        let mut pts = vec![SrcTime::new(-5000,tb)];
        let mut end = -5000;
        for gap in gaps { end += gap; pts.push(SrcTime::new(end,tb)); }
        end += 37;
        let packet_end = SrcTime::new(end,tb);
        let map = SourceMap::new(SrcTime::new(ticks,tb)).shifted(SeqTime(shift)).unwrap();
        let expected = pts.iter().enumerate().position(|(i,start)| {
            let end = pts.get(i+1).copied().unwrap_or(packet_end);
            oracle_cmp_native(map,SeqTime::ZERO,*start) != Ordering::Less
                && oracle_cmp_native(map,SeqTime::ZERO,end) == Ordering::Less
        });
        prop_assert_eq!(select_source_frame(&pts,packet_end,map,SeqTime::ZERO).unwrap(),expected);
    }
}

#[test]
fn explicit_vfr_half_open_boundaries_and_preroll() {
    let tb = Rational32::new(1, 1000);
    let pts: Vec<_> = [-20, 0, 33, 100].map(|t| SrcTime::new(t, tb)).into();
    let end = SrcTime::new(141, tb);
    for (tick, want) in [
        (-21, None),
        (-20, Some(0)),
        (-1, Some(0)),
        (0, Some(1)),
        (32, Some(1)),
        (33, Some(2)),
        (99, Some(2)),
        (100, Some(3)),
        (140, Some(3)),
        (141, None),
    ] {
        assert_eq!(
            select_source_frame(
                &pts,
                end,
                SourceMap::new(SrcTime::new(tick, tb)),
                SeqTime::ZERO
            )
            .unwrap(),
            want
        );
    }
    let map = SourceMap::new(SrcTime::new(0, tb))
        .shifted(SeqTime(33 * FLICKS_PER_SECOND / 1000 - 1))
        .unwrap();
    assert_eq!(
        select_source_frame(&pts, end, map, SeqTime::ZERO).unwrap(),
        Some(1)
    );
    assert_eq!(
        select_source_frame(&[], end, map, SeqTime::ZERO).unwrap(),
        None
    );
}

#[test]
fn malformed_maps_ranges_and_intervals_return_typed_errors() {
    let tb = Rational32::new(1, 1000);
    let map = SourceMap::new(SrcTime::new(0, tb));
    for offset in [
        ExactTime { num: 1, den: 0 },
        ExactTime { num: 1, den: -1 },
        ExactTime { num: 2, den: 4 },
        ExactTime { num: 0, den: 2 },
    ] {
        assert_eq!(
            SourceMap { offset, ..map }.mapped_time(SeqTime::ZERO),
            Err(SourceMapError::InvalidOffset)
        );
    }
    for bad in [
        Rational32::new(0, 1),
        Rational32::new(-1, 1000),
        Rational32::new(1, 0),
    ] {
        assert_eq!(
            SourceMap::new(SrcTime::new(0, bad)).validate(),
            Err(SourceMapError::InvalidTimeBase)
        );
    }
    let end = SrcTime::new(100, tb);
    for ticks in [vec![0, 0], vec![33, 0], vec![0, 100]] {
        let pts: Vec<_> = ticks.into_iter().map(|t| SrcTime::new(t, tb)).collect();
        assert_eq!(
            select_source_frame(&pts, end, map, SeqTime::ZERO),
            Err(SourceMapError::InvalidRange)
        );
    }
    assert_eq!(
        select_source_frame(
            &[SrcTime::new(0, Rational32::new(1, 90000))],
            end,
            map,
            SeqTime::ZERO
        ),
        Err(SourceMapError::TimeBaseMismatch)
    );
    assert_eq!(
        SrcRange {
            start: end,
            end: map.anchor
        }
        .contains(map, SeqTime::ZERO),
        Err(SourceMapError::InvalidRange)
    );
    assert_eq!(
        SrcRange {
            start: map.anchor,
            end
        }
        .contains_mapped_range(map, SeqTime(-1)),
        Err(SourceMapError::InvalidRange)
    );
}

#[test]
fn checked_i128_arithmetic_and_lossless_serialization() {
    let extreme = ExactTime::new(i128::MIN, i128::MAX).unwrap();
    let json = serde_json::to_string(&extreme).unwrap();
    assert_eq!(serde_json::from_str::<ExactTime>(&json).unwrap(), extreme);
    assert_eq!(
        ExactTime::new(i128::MIN, 1)
            .unwrap()
            .cmp_exact(ExactTime::new(i128::MAX, 1).unwrap())
            .unwrap(),
        Ordering::Less
    );
    assert_eq!(
        ExactTime::new(i128::MAX, 1)
            .unwrap()
            .checked_add(ExactTime::new(1, 1).unwrap()),
        Err(SourceMapError::Overflow)
    );
    assert_eq!(
        ExactTime::new(1, i128::MAX)
            .unwrap()
            .checked_add(ExactTime::new(1, i128::MAX - 1).unwrap()),
        Err(SourceMapError::Overflow)
    );
    for json in [
        r#"{"num":"01","den":"1"}"#,
        r#"{"num":"-0","den":"1"}"#,
        r#"{"num":1,"den":"1"}"#,
        r#"{"num":"1","den":"+1"}"#,
    ] {
        assert!(serde_json::from_str::<ExactTime>(json).is_err());
    }
}
