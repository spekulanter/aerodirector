use aero_dji::{
    ReadBudget, SourceTime, boxes, parse_moov, parse_srt, parse_telemetry_text, parse_text_sample,
    parse_udta,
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
