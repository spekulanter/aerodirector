use aero_music::{SAMPLE_RATE, Score, ScoreError, render, render_wav};

fn score(json: &str) -> Score {
    serde_json::from_str(json).expect("valid score json")
}

const CALM: &str = r#"{"bpm":90,"tracks":[
  {"instrument":"pad","level":60,"notes":[{"pitch":57,"start":0,"length":16},{"pitch":60,"start":0,"length":16},{"pitch":64,"start":0,"length":16}]},
  {"instrument":"pluck","notes":[{"pitch":69,"start":0,"length":2},{"pitch":72,"start":4,"length":2},{"pitch":76,"start":8,"length":2}]}
]}"#;

#[test]
fn the_length_of_a_score_is_counted_in_whole_seconds() {
    let s = score(CALM);
    // 16 eighth notes at 90 bpm last 5.33 s, rounded up to whole seconds.
    assert_eq!(s.seconds(), 6);
}

#[test]
fn rendering_is_deterministic_and_the_wav_header_is_valid() {
    let s = score(CALM);
    let a = render_wav(&s).unwrap();
    let b = render_wav(&s).unwrap();
    assert_eq!(a, b);
    assert_eq!(&a[0..4], b"RIFF");
    assert_eq!(&a[8..12], b"WAVE");
    let data_len = u32::from_le_bytes(a[40..44].try_into().unwrap()) as usize;
    assert_eq!(a.len(), 44 + data_len);
    // Stereo 16-bit: length = (seconds + 3 s tail) * rate * 4 bytes.
    let seconds = data_len / (SAMPLE_RATE as usize * 4);
    assert!((8..=10).contains(&seconds), "{seconds}");
}

#[test]
fn the_audio_is_not_silent_stays_in_range_and_fades_out() {
    let samples = render(&score(CALM)).unwrap();
    let loud = samples.iter().map(|s| s.unsigned_abs()).max().unwrap();
    assert!(loud > 1_000, "audible: {loud}");
    assert!(loud < 32_000, "no clipping: {loud}");
    let last = samples[samples.len() - 200..]
        .iter()
        .map(|s| s.unsigned_abs())
        .max()
        .unwrap();
    assert!(last < 100, "ends quietly: {last}");
}

#[test]
fn bad_scores_are_refused_with_a_reason() {
    let bad = |json: &str| score(json).validate().unwrap_err();
    assert_eq!(bad(r#"{"bpm":10,"tracks":[]}"#), ScoreError::Tempo);
    assert_eq!(bad(r#"{"bpm":90,"tracks":[]}"#), ScoreError::Empty);
    assert_eq!(
        bad(
            r#"{"bpm":90,"tracks":[{"instrument":"pad","notes":[{"pitch":10,"start":0,"length":2}]}]}"#
        ),
        ScoreError::Pitch
    );
    assert_eq!(
        bad(
            r#"{"bpm":90,"tracks":[{"instrument":"pad","notes":[{"pitch":60,"start":0,"length":0}]}]}"#
        ),
        ScoreError::ZeroLength
    );
    assert_eq!(
        bad(
            r#"{"bpm":90,"tracks":[{"instrument":"pad","level":120,"notes":[{"pitch":60,"start":0,"length":2}]}]}"#
        ),
        ScoreError::Level
    );
    // 90 bpm: 300 s is 900 eighths; one more is too long.
    assert_eq!(
        bad(
            r#"{"bpm":90,"tracks":[{"instrument":"pad","notes":[{"pitch":60,"start":900,"length":1}]}]}"#
        ),
        ScoreError::TooLong
    );
    assert!(
        serde_json::from_str::<Score>(r#"{"bpm":90,"tracks":[{"instrument":"kazoo","notes":[]}]}"#)
            .is_err()
    );
}
