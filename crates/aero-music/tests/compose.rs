use aero_music::{
    Band, ComposeSpec, Course, Instrument, MAX_SECONDS, Mood, Score, compose, render_wav,
};
use std::collections::HashSet;

fn spec(seed: u64, mood: Mood) -> ComposeSpec {
    ComposeSpec {
        seed,
        bpm: 110,
        seconds: 60,
        mood,
        peak_bar: None,
        band: None,
        course: Course::Grows,
        instruments: Vec::new(),
        drums: None,
        scenes: Vec::new(),
    }
}

fn players(score: &Score) -> HashSet<Instrument> {
    score.tracks.iter().map(|t| t.instrument).collect()
}

/// Notes that sound in a bar, and how many instruments play them.
fn bar(score: &Score, bar: u32) -> (usize, usize) {
    let in_bar = |start: u32| (bar * 8..bar * 8 + 8).contains(&start);
    let of = |t: &aero_music::Track| t.notes.iter().filter(|n| in_bar(n.start)).count();
    (
        score.tracks.iter().map(of).sum(),
        score.tracks.iter().filter(|t| of(t) > 0).count(),
    )
}

#[test]
fn every_band_and_mood_gives_a_valid_score_that_covers_the_picture() {
    for band in Band::ALL {
        for mood in Mood::ALL {
            for (seed, seconds, bpm) in [(7, 60, 110), (8, 12, 60), (9, 290, 174)] {
                let score = compose(&ComposeSpec {
                    band: Some(band),
                    seconds,
                    bpm,
                    ..spec(seed, mood)
                });
                score.validate().unwrap();
                assert!(score.seconds() >= seconds, "{} too short", band.name());
                assert!(score.seconds() <= MAX_SECONDS);
                assert!(score.tracks.len() >= 4, "{}", band.name());
            }
        }
    }
}

#[test]
fn same_seed_same_music() {
    assert_eq!(compose(&spec(1, Mood::Epic)), compose(&spec(1, Mood::Epic)));
}

#[test]
fn the_next_track_is_played_by_others_and_goes_elsewhere() {
    for mood in Mood::ALL {
        for seed in 0..12 {
            let (one, two) = (compose(&spec(seed, mood)), compose(&spec(seed + 1, mood)));
            assert_ne!(players(&one), players(&two), "{} {seed}", mood.name());
        }
    }
    // With nothing chosen at all every band has its turn before one comes back.
    let turn: HashSet<Band> = (40..49).map(|seed| Band::pick(None, None, seed)).collect();
    assert_eq!(turn.len(), Band::ALL.len());
    // The same band has other chords and another melody the next time.
    let low = |seed| {
        let score = compose(&ComposeSpec {
            band: Some(Band::Piano),
            ..spec(seed, Mood::Warm)
        });
        score.tracks[1]
            .notes
            .iter()
            .map(|n| n.pitch)
            .collect::<Vec<_>>()
    };
    let different: HashSet<Vec<u8>> = (0..10).map(low).collect();
    assert!(different.len() >= 9, "{}", different.len());
}

#[test]
fn the_piece_builds_up_from_a_quiet_start_to_its_high_point() {
    for band in Band::ALL {
        let score = compose(&ComposeSpec {
            band: Some(band),
            peak_bar: Some(14),
            ..spec(3, Mood::Warm)
        });
        let ((_, first), (loud, all)) = (bar(&score, 0), bar(&score, 14));
        assert!(
            first <= 3 && all >= first + 3,
            "{}: {first} {all}",
            band.name()
        );
        assert!(loud > bar(&score, 2).0, "{}", band.name());
    }
}

#[test]
fn the_course_can_be_even_or_strong_from_the_start() {
    let of = |course| {
        compose(&ComposeSpec {
            band: Some(Band::Orchestra),
            course,
            ..spec(5, Mood::Epic)
        })
    };
    let (even, strong) = (of(Course::Even), of(Course::Strong));
    assert!(bar(&strong, 0).1 > bar(&of(Course::Grows), 0).1 + 3);
    assert_eq!(bar(&even, 4).1, bar(&even, 20).1);
}

#[test]
fn the_wanted_instruments_play_and_no_others() {
    use Instrument as I;
    let bass = [I::Bass, I::Strings, I::Synth, I::Piano];
    for (seed, wanted) in [
        vec![I::Flute],
        vec![I::Piano, I::Brass],
        vec![I::Guitar, I::Flute, I::Strings],
        vec![I::ElectricGuitar, I::Synth, I::Choir],
        vec![
            I::Harp,
            I::Marimba,
            I::Brass,
            I::Choir,
            I::Piano,
            I::Strings,
        ],
    ]
    .into_iter()
    .enumerate()
    {
        for band in Band::ALL {
            let score = compose(&ComposeSpec {
                band: Some(band),
                instruments: wanted.clone(),
                drums: Some(false),
                ..spec(seed as u64, Mood::Calm)
            });
            score.validate().unwrap();
            let heard = players(&score);
            for one in &wanted {
                assert!(heard.contains(one), "{}: no {one:?}", band.name());
            }
            for one in &heard {
                assert!(
                    wanted.contains(one) || bass.contains(one),
                    "{}: {one:?}",
                    band.name()
                );
            }
            assert!(bar(&score, 0).0 > 0, "{} starts silent", band.name());
        }
    }
    let with = compose(&ComposeSpec {
        band: Some(Band::Piano),
        drums: Some(true),
        ..spec(1, Mood::Calm)
    });
    assert!(players(&with).contains(&I::Drums));
}

#[test]
fn notes_belong_to_one_key_that_may_rise_at_the_high_point() {
    let mut risen = 0;
    for seed in 0..30 {
        for mood in Mood::ALL {
            let score = compose(&ComposeSpec {
                peak_bar: Some(12),
                scenes: vec![6],
                ..spec(seed, mood)
            });
            let classes = |after: bool| -> HashSet<u8> {
                let notes = score
                    .tracks
                    .iter()
                    .filter(|t| t.instrument != Instrument::Drums)
                    .flat_map(|t| &t.notes);
                notes
                    .filter(|n| (n.start >= 12 * 8) == after)
                    .map(|n| n.pitch % 12)
                    .collect()
            };
            let (before, after) = (classes(false), classes(true));
            assert!(before.len() <= 7, "{} {seed}: {before:?}", mood.name());
            assert!(after.len() <= 7, "{} {seed}: {after:?}", mood.name());
            risen += u32::from(before.union(&after).count() > 7);
        }
    }
    // Often enough to surprise, not so often that one waits for it.
    assert!((20..=75).contains(&risen), "{risen} of 150");
}

#[test]
#[allow(clippy::cast_precision_loss, clippy::float_arithmetic)]
fn the_app_finds_the_high_point_where_it_was_ordered() {
    let found = |band: Band, seed: u64| {
        let (slow, fast) = band.tempo();
        let bpm = u32::midpoint(slow, fast);
        // The bar that begins nearest to second 30.
        let peak = (30 * bpm + 120) / 240;
        let samples = aero_music::render(&compose(&ComposeSpec {
            band: Some(band),
            bpm,
            peak_bar: Some(peak),
            ..spec(seed, band.moods()[0])
        }))
        .unwrap();
        // One ear, at half the rate.
        let heard: Vec<f32> = samples
            .chunks(4)
            .map(|two| f32::from(two[0]) / 32_768.0)
            .collect();
        let rhythm = aero_music::beats::find_rhythm(&heard).expect("a rhythm");
        (rhythm.peak_ms, peak * 240_000 / bpm)
    };
    std::thread::scope(|scope| {
        for band in Band::ALL {
            scope.spawn(move || {
                for seed in [2, 3] {
                    let (peak, wanted) = found(band, seed);
                    assert!(
                        peak.abs_diff(wanted) < 3_000,
                        "{} {seed}: {peak} instead of {wanted} ms",
                        band.name()
                    );
                }
            });
        }
    });
}

#[test]
fn it_renders_and_longest_edit_fits() {
    let wav = render_wav(&compose(&ComposeSpec {
        bpm: 140,
        seconds: 90,
        peak_bar: Some(12),
        ..spec(9, Mood::Bright)
    }))
    .unwrap();
    assert!(wav.len() > 1_000_000);
}

#[test]
fn a_new_scene_brings_another_melody_but_not_beside_the_high_point() {
    let with = |scenes: Vec<u32>| {
        compose(&ComposeSpec {
            band: Some(Band::Guitar),
            peak_bar: Some(16),
            scenes,
            ..spec(4, Mood::Bright)
        })
    };
    let notes = |score: &Score, bars: std::ops::Range<u32>| -> Vec<(u32, u8)> {
        let inside = |n: &&aero_music::Note| (bars.start * 8..bars.end * 8).contains(&n.start);
        let tracks = score
            .tracks
            .iter()
            .filter(|t| t.instrument != Instrument::Drums);
        tracks
            .flat_map(|t| t.notes.iter().filter(inside).map(|n| (n.start, n.pitch)))
            .collect()
    };
    let (plain, turned) = (with(Vec::new()), with(vec![8, 9, 15]));
    turned.validate().unwrap();
    assert_eq!(notes(&plain, 0..7), notes(&turned, 0..7));
    assert_ne!(notes(&plain, 8..15), notes(&turned, 8..15));
    assert_eq!(notes(&plain, 16..22), notes(&turned, 16..22));
    assert_eq!(with(vec![15, 17, 1]), plain);
}
