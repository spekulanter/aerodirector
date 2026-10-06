use aero_dji::{
    Claim, ColorProfile, Confidence, Derivation, Field, Provenance, Rational, ReadBudget,
    ResolveInput, SourceTime, Unit, UserOverrides, Value, boxes, build_telemetry_series,
    parse_ffprobe_json, parse_moov, parse_srt, parse_telemetry_text, parse_text_sample, parse_udta,
    resolve_summary,
};
use proptest::prelude::*;
const BUDGET: ReadBudget = ReadBudget {
    max_bytes: 16_384,
    max_samples: 128,
    max_claims: 128,
    max_boxes: 128,
};
proptest! {
    #![proptest_config(ProptestConfig { cases: 10_000, failure_persistence: None, ..ProptestConfig::default() })]
    #[test]
    fn arbitrary_unicode_srt_does_not_panic(chars in prop::collection::vec(any::<char>(), 0..1024)) {
        let text = chars.into_iter().collect::<String>();
        let _ = parse_srt(&text, BUDGET);
        let _ = parse_telemetry_text(&text, SourceTime { ticks: 0, timescale: 30000 }, "synthetic", BUDGET);
    }
    #[test]
    fn mutated_family_cues_do_not_panic(family in 0usize..6, insert in ".{0,128}", at in any::<usize>()) {
        let fixtures = [include_str!("fixtures/family1.srt"), include_str!("fixtures/family2.srt"), include_str!("fixtures/family2b.srt"), include_str!("fixtures/family2c.srt"), include_str!("fixtures/family3.srt"), include_str!("fixtures/family3b.srt")];
        let mut text = fixtures[family].to_string(); let mut pos = at % (text.len() + 1);
        while !text.is_char_boundary(pos) { pos -= 1; }
        text.insert_str(pos, &insert); let _ = parse_srt(&text, BUDGET);
    }
    #[test]
    fn arbitrary_mp4_and_legacy_samples_do_not_panic(bytes in prop::collection::vec(any::<u8>(), 0..1024)) {
        let _ = boxes(&bytes, BUDGET); let _ = parse_udta(&bytes, BUDGET); let _ = parse_moov(&bytes, BUDGET);
        let _ = parse_text_sample(&bytes, SourceTime { ticks: 0, timescale: 30000 }, 0, BUDGET);
    }
    #[test]
    fn mutated_movie_tables_do_not_panic(at in any::<usize>(), replacement in any::<u8>(), cut in any::<usize>()) {
        let mut bytes = include_bytes!("fixtures/mini3-synthetic.mp4").to_vec();
        let i = at % bytes.len(); bytes[i] = replacement;
        bytes.truncate(cut % (bytes.len() + 1));
        if let Ok(top) = boxes(&bytes, BUDGET) {
            for b in top { if b.kind == *b"moov" { let _ = parse_moov(b.payload, BUDGET); } }
        }
    }

}

proptest! {
    #![proptest_config(ProptestConfig { cases: 10_000, failure_persistence: None, ..ProptestConfig::default() })]
    #[test]
    fn targeted_extended_box_sizes_do_not_panic(size in prop_oneof![Just(0u64), Just(1), Just(16), Just(u64::MAX), any::<u64>()], extended in any::<bool>()) {
        let mut bytes = Vec::new();
        if extended || size > u64::from(u32::MAX) {
            bytes.extend_from_slice(&1u32.to_be_bytes()); bytes.extend_from_slice(b"free");
            bytes.extend_from_slice(&size.to_be_bytes());
        } else {
            bytes.extend_from_slice(&(size as u32).to_be_bytes()); bytes.extend_from_slice(b"free");
        }
        let _ = boxes(&bytes, ReadBudget::default());
    }
    #[test]
    fn targeted_table_counts_around_sample_budget_do_not_panic(table in 0usize..3, delta in -1i32..3, default_budget in any::<bool>()) {
        let budget = if default_budget { ReadBudget::default() } else { BUDGET };
        let count = (budget.max_samples as i32 + delta) as u32;
        let mut bytes = include_bytes!("fixtures/mini3-synthetic.mp4").to_vec();
        let tag = [b"stsz", b"stco", b"stsc"][table];
        let position = bytes.windows(4).position(|b| b == tag).unwrap();
        let field = position + if table == 0 { 12 } else { 8 };
        bytes[field..field + 4].copy_from_slice(&count.to_be_bytes());
        let top = boxes(&bytes, budget).unwrap();
        let moov = top.iter().find(|b| b.kind == *b"moov").unwrap();
        let result = parse_moov(moov.payload, budget);
        prop_assert!(result.is_err());
        if count as usize > budget.max_samples { prop_assert_eq!(result.unwrap_err(), aero_dji::BoxError::Budget); }
    }
}
// Long-token campaigns use fewer cases, independently of the existing 40k
// no-panic cases. Every generated token is admitted by the default byte budget.
proptest! {
    #![proptest_config(ProptestConfig { cases: 128, failure_persistence: None, ..ProptestConfig::default() })]
    #[test]
    fn long_slash_and_dot_tokens_with_default_budget_do_not_panic(length in 65_536usize..131_073, slashes in any::<bool>()) {
        let token = if slashes { format!("1{}1", "/".repeat(length)) } else { format!("1{}1", ".".repeat(length)) };
        let text = format!("1\r00:00:00,000 --> 00:00:01,000\r[shutter: {token}]\r\r");
        let cues = parse_srt(&text, ReadBudget::default());
        prop_assert_eq!(cues.len(), 1);
        prop_assert!(cues[0].claims.is_empty());
        let c = parse_telemetry_text(&format!("SS {token}"), SourceTime { ticks: 0, timescale: 1 }, "synthetic", ReadBudget::default());
        prop_assert!(c.is_empty());
    }
}

const FFPROBE_SEED: &str = r#"{"streams":[{"codec_type":"video","codec_name":"hevc","profile":"Main 10",
    "width":3840,"height":2160,"pix_fmt":"yuv420p10le","r_frame_rate":"30000/1001",
    "avg_frame_rate":"30000/1001","color_transfer":"arib-std-b67","duration":"81.147733",
    "bit_rate":"100044910"}],"format":{"duration":"82.000000","bit_rate":"99036380",
    "tags":{"creation_time":"2000-01-01T00:00:00.000000Z"}}}"#;

fn arbitrary_claim() -> impl Strategy<Value = Claim> {
    let field = prop::sample::select(vec![
        Field::ModelCode,
        Field::DroneModel,
        Field::ColorProfile,
        Field::Latitude,
        Field::Longitude,
        Field::GpsAltitude,
        Field::RelativeAltitude,
        Field::AbsoluteAltitude,
        Field::HorizontalSpeed,
        Field::VerticalSpeed,
        Field::DroneYaw,
        Field::Iso,
    ]);
    let value = prop_oneof![
        ".{0,12}".prop_map(Value::Text),
        prop::sample::select(vec![
            ColorProfile::Normal,
            ColorProfile::Hlg,
            ColorProfile::DLogM
        ])
        .prop_map(Value::Color),
        (any::<i64>(), 1..=u64::MAX).prop_map(|(n, d)| Value::Number {
            value: Rational::new(n, d).unwrap(),
            unit: Unit::Degrees,
        }),
        // Plausible coordinates, so real movement is derived often.
        (-90_000_000i64..90_000_000, Just(1_000_000u64)).prop_map(|(n, d)| Value::Number {
            value: Rational::new(n, d).unwrap(),
            unit: Unit::Degrees,
        }),
    ];
    let time = prop_oneof![
        Just(None),
        (
            -5_000i64..5_000,
            prop::sample::select(vec![0u32, 1, 1000, 30_000, u32::MAX])
        )
            .prop_map(|(ticks, timescale)| Some(SourceTime { ticks, timescale })),
        (any::<i64>(), any::<u32>())
            .prop_map(|(ticks, timescale)| Some(SourceTime { ticks, timescale })),
    ];
    let confidence = prop::sample::select(vec![
        Confidence::Certain,
        Confidence::High,
        Confidence::Guess,
    ]);
    let extractor = prop::sample::select(vec!["dji.udta", "dji.srt", "dji.capabilities", "x"]);
    (field, value, confidence, extractor, time).prop_map(
        |(field, value, confidence, extractor, time)| Claim {
            field,
            value,
            confidence,
            provenance: Provenance {
                extractor,
                version: 1,
                location: String::new(),
                time,
            },
        },
    )
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 10_000, failure_persistence: None, ..ProptestConfig::default() })]
    #[test]
    fn arbitrary_ffprobe_bytes_do_not_panic(bytes in prop::collection::vec(any::<u8>(), 0..2048)) {
        let _ = parse_ffprobe_json(&bytes, BUDGET);
    }
    #[test]
    fn mutated_ffprobe_json_does_not_panic(at in any::<usize>(), insert in ".{0,24}", cut in any::<usize>(), replace in any::<bool>()) {
        let mut text = FFPROBE_SEED.to_string();
        let mut pos = at % (text.len() + 1);
        while !text.is_char_boundary(pos) { pos -= 1; }
        if replace {
            let mut end = (pos + insert.len()).min(text.len());
            while !text.is_char_boundary(end) { end -= 1; }
            text.replace_range(pos..end, &insert);
        } else {
            text.insert_str(pos, &insert);
        }
        let mut end = cut % (text.len() + 1);
        while !text.is_char_boundary(end) { end -= 1; }
        if cut % 4 == 0 { text.truncate(end); }
        if let Ok(facts) = parse_ffprobe_json(text.as_bytes(), BUDGET) {
            for r in [facts.r_frame_rate, facts.avg_frame_rate, facts.video_duration, facts.container_duration].into_iter().flatten() {
                prop_assert!(r.denominator > 0);
            }
        }
    }
    #[test]
    fn arbitrary_claims_keep_series_and_summary_invariants(
        claims in prop::collection::vec(arbitrary_claim(), 0..48),
        max_samples in 1usize..16,
    ) {
        let budget = ReadBudget { max_samples, max_claims: 40, ..BUDGET };
        let series = build_telemetry_series(&claims, budget);
        prop_assert!(series.samples.len() <= max_samples);
        let mut last_cumulative: Option<Rational> = None;
        for pair in series.samples.windows(2) {
            let (a, b) = (pair[0].time, pair[1].time);
            let (lhs, rhs) = (i128::from(a.ticks) * i128::from(b.timescale), i128::from(b.ticks) * i128::from(a.timescale));
            prop_assert!(lhs < rhs, "time must be strictly increasing");
        }
        for sample in &series.samples {
            prop_assert!(sample.time.timescale != 0);
            if let Some(d) = sample.derived {
                prop_assert_eq!(d.derivation, Derivation::Derived);
                prop_assert!(d.speed_mps.numerator >= 0 && d.step_m.numerator >= 0);
                if let Some(h) = d.heading_deg {
                    prop_assert!(h.numerator >= 0 && h.numerator < 360 * i64::try_from(h.denominator).unwrap());
                }
                if let Some(prev) = last_cumulative {
                    prop_assert!(i128::from(d.cumulative_m.numerator) * i128::from(prev.denominator)
                        >= i128::from(prev.numerator) * i128::from(d.cumulative_m.denominator));
                }
                last_cumulative = Some(d.cumulative_m);
            }
        }
        let summary = resolve_summary(ResolveInput {
            claims: &claims,
            ffprobe: None,
            telemetry: Some(&series),
            overrides: &UserOverrides::default(),
        });
        // Unknown stays unknown: probe-only fields never appear without a probe.
        prop_assert!(summary.codec.is_none() && summary.resolution.is_none() && summary.duration.is_none());
        let overridden = resolve_summary(ResolveInput {
            claims: &claims,
            ffprobe: None,
            telemetry: None,
            overrides: &UserOverrides { model: Some("M".into()), color_profile: Some(ColorProfile::DLog) },
        });
        prop_assert_eq!(overridden.color_profile.map(|c| c.value), Some(ColorProfile::DLog));
        prop_assert!(overridden.conflicts.iter().all(|c| c.field != "color_profile" && c.field != "model"));
    }
}
