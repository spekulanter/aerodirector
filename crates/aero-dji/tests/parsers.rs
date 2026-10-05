use aero_dji::{
    Claim, ColorProfile, Confidence, Field, Rational, ReadBudget, SourceTime, Value, boxes,
    capability_claims, parse_moov, parse_srt, parse_telemetry_text, parse_text_sample, parse_udta,
};
const BUDGET: ReadBudget = ReadBudget {
    max_bytes: 16 * 1024 * 1024,
    max_samples: 100_000,
    max_claims: 100_000,
    max_boxes: 4096,
};
const FAMILIES: [&str; 6] = [
    include_str!("fixtures/family1.srt"),
    include_str!("fixtures/family2.srt"),
    include_str!("fixtures/family2b.srt"),
    include_str!("fixtures/family2c.srt"),
    include_str!("fixtures/family3.srt"),
    include_str!("fixtures/family3b.srt"),
];
fn rational(claims: &[Claim], field: Field) -> Rational {
    match &claims
        .iter()
        .find(|c| c.field == field)
        .expect("field present")
        .value
    {
        Value::Number { value, .. } => *value,
        _ => panic!("numeric claim"),
    }
}
fn n(numerator: i64, denominator: u64) -> Rational {
    Rational::new(numerator, denominator).unwrap()
}
#[test]
fn all_six_families_have_exact_cue_time_and_provenance() {
    for text in FAMILIES {
        let cues = parse_srt(text, BUDGET);
        assert_eq!(cues.len(), 2);
        assert_eq!(
            cues[1].start,
            SourceTime {
                ticks: 40,
                timescale: 1000
            }
        );
        assert_eq!(cues[1].end.ticks, 80);
        for c in &cues[1].claims {
            assert_eq!(c.provenance.time, Some(cues[1].start));
            assert_eq!(c.provenance.extractor, "dji.srt");
            assert_eq!(c.provenance.version, 1);
        }
        assert_eq!(rational(&cues[0].claims, Field::Latitude), n(3, 2));
        assert_eq!(rational(&cues[0].claims, Field::Longitude), n(5, 2));
    }
}
#[test]
fn bracketed_units_and_multiple_pairs() {
    let c = &parse_srt(FAMILIES[0], BUDGET)[0].claims;
    assert_eq!(rational(c, Field::RelativeAltitude), n(13, 10));
    assert_eq!(rational(c, Field::AbsoluteAltitude), n(6643, 50));
    assert_eq!(rational(c, Field::Iso), n(2700, 1));
    assert_eq!(rational(c, Field::Shutter), n(1, 30));
    assert_eq!(rational(c, Field::FNumber), n(17, 10));
}
#[test]
fn gps_function_units_home_and_ambiguous_height() {
    let c = &parse_srt(FAMILIES[1], BUDGET)[0].claims;
    assert_eq!(rational(c, Field::GpsAltitude), n(349, 5));
    assert_eq!(rational(c, Field::HomeAltitude), n(50, 1));
    assert_eq!(rational(c, Field::DistanceHome), n(26, 5));
    assert!(
        !c.iter()
            .any(|c| matches!(c.field, Field::AbsoluteAltitude | Field::RelativeAltitude))
    );
    let c = &parse_srt(FAMILIES[2], BUDGET)[0].claims;
    assert_eq!(rational(c, Field::Height), n(3, 10));
}
#[test]
fn single_line_camera_speed_and_attitude() {
    let c = &parse_srt(FAMILIES[3], BUDGET)[0].claims;
    assert_eq!(rational(c, Field::Shutter), n(1, 400));
    assert_eq!(rational(c, Field::FNumber), n(28, 5));
    assert_eq!(rational(c, Field::Ev), n(-7, 10));
    assert_eq!(rational(c, Field::VerticalSpeed), n(-6, 5));
    assert_eq!(rational(c, Field::DronePitch), n(1, 1));
    assert_eq!(rational(c, Field::DroneRoll), n(2, 1));
    assert_eq!(rational(c, Field::GimbalYaw), n(10, 1));
    let text = "F/1.7, GPS (2.5, 1.5, 12), HOME (4.5, 3.5, 1)";
    let c = parse_telemetry_text(
        text,
        SourceTime {
            ticks: 0,
            timescale: 1,
        },
        "synthetic",
        BUDGET,
    );
    assert_eq!(rational(&c, Field::Latitude), n(3, 2));
    assert_eq!(rational(&c, Field::Longitude), n(5, 2));
    assert_eq!(rational(&c, Field::HomeLatitude), n(7, 2));
    let c = parse_telemetry_text(
        "GPS(1.5,2.5,12)",
        SourceTime {
            ticks: 0,
            timescale: 1,
        },
        "synthetic",
        BUDGET,
    );
    assert_eq!(rational(&c, Field::Latitude), n(3, 2));
}
#[test]
fn html_families_normalize_focal_and_color() {
    for (index, aperture, color) in [
        (4, n(14, 5), ColorProfile::Normal),
        (5, n(9, 5), ColorProfile::DLogM),
    ] {
        let c = &parse_srt(FAMILIES[index], BUDGET)[0].claims;
        assert_eq!(rational(c, Field::FocalLength), n(24, 1));
        assert_eq!(rational(c, Field::FNumber), aperture);
        let color_claim = c.iter().find(|c| c.field == Field::ColorProfile).unwrap();
        assert_eq!(color_claim.value, Value::Color(color));
        assert_eq!(color_claim.confidence, Confidence::Certain);
    }
    let c = &parse_srt(FAMILIES[5], BUDGET)[0].claims;
    assert_eq!(rational(c, Field::Shutter), n(1, 6400));
    assert_eq!(rational(c, Field::Tint), n(0, 1));
    assert_eq!(rational(c, Field::AbsoluteAltitude), n(-122769, 1000));
}
#[test]
fn unknown_color_and_invalid_numbers_do_not_become_claims() {
    let c = parse_telemetry_text(
        "[color_md: injected] [latitude: 999] [iso: -1] [fnum: NaN] [shutter: 1/0] ISO 1.5",
        SourceTime {
            ticks: 0,
            timescale: 1,
        },
        "synthetic",
        BUDGET,
    );
    assert!(c.is_empty());
}
#[test]
fn bom_crlf_malformed_cues_and_overflows() {
    assert_eq!(
        parse_srt(
            &format!("\u{feff}{}", FAMILIES[0].replace('\n', "\r\n")),
            BUDGET
        )
        .len(),
        2
    );
    let malformed = "1\n00:60:00,000 --> 00:00:00,000\nISO 100\n\n2\n99999999999999:00:00,000 --> 00:00:01,000\nISO 100\n\n3\n00:00:01,000 --> 00:00:00,000\nISO 100";
    assert!(parse_srt(malformed, BUDGET).is_empty());
    assert_eq!(
        parse_srt(
            FAMILIES[0],
            ReadBudget {
                max_samples: 1,
                ..BUDGET
            }
        )
        .len(),
        1
    );
    assert!(
        parse_srt(
            FAMILIES[0],
            ReadBudget {
                max_bytes: 1,
                ..BUDGET
            }
        )
        .is_empty()
    );
}
#[test]
fn legacy_udta_model_color_snapshot_and_private_fields() {
    let claims = parse_udta(include_bytes!("fixtures/mini3-udta.bin"), BUDGET).unwrap();
    let model = claims
        .iter()
        .find(|c| c.field == Field::DroneModel)
        .unwrap();
    assert_eq!(model.value, Value::Text("DJI Mini 3".into()));
    assert_eq!(model.confidence, Confidence::High);
    assert!(!claims.iter().any(|c| c.field == Field::ColorProfile));
    let color = capability_claims(model).pop().unwrap();
    assert_eq!(color.confidence, Confidence::High);
    assert_eq!(color.provenance.extractor, "dji.capabilities");
    assert_eq!(color.provenance.version, 1);
    assert!(claims.iter().all(|c| c.provenance.time.is_none()));
    assert_eq!(rational(&claims, Field::GimbalPitch), n(-90, 1));
    assert!(!format!("{claims:?}").contains("DO_NOT_EXPOSE"));
    let unknown = b"\0\0\0\x20\xa9mdlFC9999\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0";
    let c = parse_udta(unknown, BUDGET).unwrap();
    assert_eq!(c.len(), 1);
    assert_eq!(c[0].field, Field::ModelCode);
}
#[test]
fn legacy_text_length_padding_and_native_time() {
    let time = SourceTime {
        ticks: 30000,
        timescale: 30000,
    };
    let bytes = include_bytes!("fixtures/mini3-text.bin");
    let c = parse_text_sample(bytes, time, 1, BUDGET);
    assert_eq!(rational(&c, Field::Iso), n(100, 1));
    assert_eq!(rational(&c, Field::Shutter), n(1, 800));
    assert!(
        c.iter()
            .all(|c| c.provenance.extractor == "dji.text" && c.provenance.time == Some(time))
    );
    assert!(!c.iter().any(|c| c.field == Field::ColorProfile));
    assert!(parse_text_sample(&bytes[..40], time, 0, BUDGET).is_empty());
}
#[test]
fn synthetic_mp4_chunk_and_pts_mapping() {
    let bytes = include_bytes!("fixtures/mini3-synthetic.mp4");
    let moov = boxes(bytes, BUDGET)
        .unwrap()
        .into_iter()
        .find(|b| b.kind == *b"moov")
        .unwrap();
    let movie = parse_moov(moov.payload, BUDGET).unwrap();
    let text = movie.tracks.iter().find(|t| t.codec == *b"text").unwrap();
    assert_eq!(text.samples.len(), 2);
    assert_eq!(text.samples[1].time.ticks, 30000);
    assert_eq!(text.samples[1].offset, text.samples[0].offset + 256);
    for sample in &text.samples {
        let start = sample.offset as usize;
        assert!(
            !parse_text_sample(
                &bytes[start..start + sample.size as usize],
                sample.time,
                0,
                BUDGET
            )
            .is_empty()
        );
    }
    assert!(
        parse_moov(
            moov.payload,
            ReadBudget {
                max_samples: 1,
                ..BUDGET
            }
        )
        .is_err()
    );
}
#[test]
fn box_sizes_extended_to_end_truncation_and_budget() {
    assert!(
        boxes(b"\0\0\0\x01free\0\0\0\0\0\0\0\x10", BUDGET).unwrap()[0]
            .payload
            .is_empty()
    );
    assert_eq!(
        boxes(b"\0\0\0\0freeabc", BUDGET).unwrap()[0].payload,
        b"abc"
    );
    assert!(boxes(b"\0\0\0\x04free", BUDGET).is_err());
    assert!(boxes(b"\0\0\0\x09free", BUDGET).is_err());
    assert!(
        boxes(
            b"\0\0\0\x08free",
            ReadBudget {
                max_boxes: 0,
                ..BUDGET
            }
        )
        .is_err()
    );
}
#[test]
fn legacy_third_gps_component_is_never_asserted_as_altitude() {
    let c = parse_text_sample(
        include_bytes!("fixtures/mini3-text.bin"),
        SourceTime {
            ticks: 0,
            timescale: 30000,
        },
        0,
        BUDGET,
    );
    assert_eq!(rational(&c, Field::GpsThird), n(12, 1));
    assert!(!c.iter().any(|c| matches!(
        c.field,
        Field::GpsAltitude | Field::AbsoluteAltitude | Field::RelativeAltitude
    )));
    let c = parse_srt(
        FAMILIES[0],
        ReadBudget {
            max_claims: 1,
            ..BUDGET
        },
    );
    assert_eq!(c.iter().map(|c| c.claims.len()).sum::<usize>(), 1);
    let c = parse_udta(
        include_bytes!("fixtures/mini3-udta.bin"),
        ReadBudget {
            max_claims: 1,
            ..BUDGET
        },
    )
    .unwrap();
    assert_eq!(c.len(), 1);
}
#[test]
fn ss_plain_reciprocal_and_already_rational_seconds() {
    for text in ["SS 400", "SS 400.0", "SS 1/400", "SS 1.0/400.0"] {
        let claims = parse_telemetry_text(
            text,
            SourceTime {
                ticks: 0,
                timescale: 1,
            },
            "synthetic",
            BUDGET,
        );
        assert_eq!(rational(&claims, Field::Shutter), n(1, 400));
    }
}
#[test]
fn whitespace_blank_cues_and_all_line_endings() {
    for newline in ["\n", "\r\n", "\r"] {
        let text = FAMILIES[0]
            .replace("\n\n", "\n \t \n")
            .replace('\n', newline);
        assert_eq!(parse_srt(&text, ReadBudget::default()).len(), 2);
    }
}
#[test]
fn iso_6709_with_optional_altitude_preserves_lat_lon() {
    for gps in [
        "+01.5000+002.5000/",
        "+01.5000+002.5000+012.0/",
        "-01.5000-002.5000-012.0/",
    ] {
        let mut payload = Vec::new();
        payload.extend_from_slice(&((gps.len() + 12) as u32).to_be_bytes());
        payload.extend_from_slice(b"\xa9xyz");
        payload.extend_from_slice(&(gps.len() as u16).to_be_bytes());
        payload.extend_from_slice(&0xff7fu16.to_be_bytes());
        payload.extend_from_slice(gps.as_bytes());
        let claims = parse_udta(&payload, BUDGET).unwrap();
        let sign = if gps.starts_with('-') { -1 } else { 1 };
        assert_eq!(rational(&claims, Field::Latitude), n(sign * 3, 2));
        assert_eq!(rational(&claims, Field::Longitude), n(sign * 5, 2));
        assert_eq!(claims.len(), 2); // altitude deliberately ignored
    }
}
#[test]
fn capability_step_consumes_only_resolved_supported_model() {
    let claims = parse_udta(include_bytes!("fixtures/mini3-udta.bin"), BUDGET).unwrap();
    let mut model = claims
        .iter()
        .find(|c| c.field == Field::DroneModel)
        .unwrap()
        .clone();
    assert_eq!(
        capability_claims(&model)[0].value,
        Value::Color(ColorProfile::Normal)
    );
    model.confidence = Confidence::Guess;
    assert!(capability_claims(&model).is_empty());
    model.confidence = Confidence::High;
    model.value = Value::Text("unknown".into());
    assert!(capability_claims(&model).is_empty());
    let code = claims.iter().find(|c| c.field == Field::ModelCode).unwrap();
    assert!(capability_claims(code).is_empty());
}

#[test]
fn default_budget_newline_and_short_token_stress_preserves_cues() {
    let budget = ReadBudget::default();
    assert!(parse_srt(&"\n".repeat(budget.max_bytes), budget).is_empty());
    let mut text = "\n".repeat(budget.max_bytes - FAMILIES[0].len());
    text.push_str(FAMILIES[0]);
    assert_eq!(parse_srt(&text, budget), parse_srt(FAMILIES[0], budget));
    let header = "1\n00:00:00,000 --> 00:00:01,000\n";
    let mut text = header.to_string();
    text.push_str(&"x\n".repeat((budget.max_bytes - header.len() - 14) / 2));
    text.push_str("[iso: 100]\n");
    assert!(text.len() <= budget.max_bytes);
    let cues = parse_srt(&text, budget);
    assert_eq!(cues.len(), 1);
    assert_eq!(rational(&cues[0].claims, Field::Iso), n(100, 1));
}
#[test]
fn malformed_srt_block_does_not_reinterpret_payload_as_cue() {
    let invalid = "bad index\n1\n00:00:00,000 --> 00:00:01,000\n[iso: 200]\n\n";
    let text = format!("{invalid}{}", FAMILIES[0]);
    assert_eq!(parse_srt(&text, BUDGET), parse_srt(FAMILIES[0], BUDGET));
    let text = format!(
        "1\n{}\n[iso: 200]\n\n{}",
        ":".repeat(1_000_000),
        FAMILIES[0]
    );
    assert_eq!(parse_srt(&text, BUDGET), parse_srt(FAMILIES[0], BUDGET));
}
