use aero_music::{ComposeSpec, Mood, compose, render_wav};

fn spec(seed: u64, mood: Mood) -> ComposeSpec {
    ComposeSpec {
        seed,
        bpm: 110,
        seconds: 60,
        mood,
        peak_bar: None,
    }
}

#[test]
fn every_mood_gives_a_valid_score_that_covers_the_picture() {
    for mood in Mood::ALL {
        let score = compose(&spec(7, mood));
        score.validate().unwrap();
        assert!(score.seconds() >= 60, "{} is too short", mood.name());
        assert!(score.tracks.len() >= 4);
    }
}

#[test]
fn same_seed_same_music_and_other_seeds_differ() {
    assert_eq!(compose(&spec(1, Mood::Epic)), compose(&spec(1, Mood::Epic)));
    assert_ne!(compose(&spec(1, Mood::Epic)), compose(&spec(2, Mood::Epic)));
}

#[test]
fn the_piece_builds_up_from_a_quiet_start() {
    let score = compose(&spec(3, Mood::Warm));
    let first_bar_tracks = score
        .tracks
        .iter()
        .filter(|t| t.notes.iter().any(|n| n.start < 8))
        .count();
    assert_eq!(first_bar_tracks, 1, "only the pad plays in the first bar");
}

#[test]
fn it_renders_and_longest_edit_fits() {
    let long = ComposeSpec {
        seed: 9,
        bpm: 140,
        seconds: 90,
        mood: Mood::Bright,
        peak_bar: Some(12),
    };
    let wav = render_wav(&compose(&long)).unwrap();
    assert!(wav.len() > 1_000_000);
}
