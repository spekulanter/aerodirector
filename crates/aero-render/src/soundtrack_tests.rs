use super::*;
use crate::script::tests::{graph, media, segment};
use aero_core::{
    sound::{MusicPart, VolumePoint},
    time::SeqTime,
};
use aero_media::runner::{SystemRunner, quiet_command};

/// Three seconds; every clip shows frames 100 to 130 of the video.
fn film(sounds: Vec<Sound>) -> RenderGraph {
    RenderGraph {
        sounds,
        ..graph(vec![segment(0, 0), segment(1, 0), segment(2, 0)])
    }
}

fn sound(place: SoundPlace, length_ms: u32, cue_ms: u32) -> Sound {
    Sound {
        id: 7,
        name: "auto".into(),
        file_path: "auto.wav".into(),
        file_ms: 10_000,
        start_ms: 1000,
        length_ms,
        cue_ms,
        place,
        db_tenths: -30,
        side: 0,
        fade_in_ms: 0,
        fade_out_ms: 0,
        duck_tenths: 0,
        protected: false,
    }
}

fn moment(frame: u32) -> SoundPlace {
    SoundPlace::Moment {
        media_id: MediaId(1),
        frame,
    }
}

fn places(graph: &RenderGraph) -> Vec<(u32, u32, u32)> {
    heard(graph, &media(false))
        .iter()
        .flat_map(|h| &h.pieces)
        .map(|p| (p.at, p.length, p.start))
        .collect()
}

#[test]
fn a_moment_is_heard_wherever_the_film_shows_it() {
    // Half a second into every clip, with 200 ms of sound before it.
    let film_ = film(vec![sound(moment(115), 500, 200)]);
    let wanted = [(300, 500, 1000), (1300, 500, 1000), (2300, 500, 1000)];
    assert_eq!(places(&film_), wanted);
    // A moment that was cut out of the film is silent.
    assert!(places(&film(vec![sound(moment(131), 500, 200)])).is_empty());
}

#[test]
fn an_accent_stays_on_its_cut() {
    let accent = |clip: u64, offset_ms: i32, cue: u32| {
        let place = SoundPlace::Cut {
            clip_id: ClipId(clip),
            offset_ms,
        };
        sound(place, 900, cue)
    };
    let mut film_ = film(vec![accent(2, 0, 600)]);
    for (segment, id) in film_.segments.iter_mut().zip(1..) {
        segment.clip_id = ClipId(id);
    }
    assert_eq!(places(&film_), [(400, 900, 1000)]);
    film_.sounds = vec![accent(2, -300, 0)];
    assert_eq!(places(&film_), [(700, 900, 1000)]);
    // The first cut is the start of the film: what rises into it is not heard.
    film_.sounds = vec![accent(1, 0, 600)];
    assert_eq!(places(&film_), [(0, 300, 1600)]);
    // The film ends before the sound does, and a clip that is gone is silent.
    film_.sounds = vec![accent(3, 400, 0), accent(9, 0, 0)];
    assert_eq!(places(&film_), [(2400, 600, 1000)]);
    // In a transition it is loudest in the middle.
    film_.segments[1].transition_in_frames = 12;
    film_.sounds = vec![accent(2, 0, 600)];
    assert_eq!(places(&film_), [(600, 900, 1000)]);
}

#[test]
fn a_sound_ends_with_its_shot() {
    let film = film(vec![sound(moment(115), 4000, 2000)]);
    // The film begins at 0, later shots let a little through at their edges.
    let wanted = [
        (0, 1400, 1000 + 1500),
        (750, 1650, 1000 + 1250),
        (1750, 1250, 1000 + 1250),
    ];
    assert_eq!(places(&film), wanted);
    let first = &heard(&film, &media(false))[0].pieces[0];
    assert_eq!((first.fade_in, first.fade_out), (EDGE, EDGE));
}

#[test]
fn speed_and_ramps_move_the_moment() {
    // A quarter of the way through the video of the clip.
    let at = |ramp| played(ramp, 0.25);
    for (ramp, wanted) in [
        (SpeedRamp::None, 0.25),
        (SpeedRamp::SpeedUp, 0.366),
        (SpeedRamp::SlowDown, 0.177),
        (SpeedRamp::Freeze, 0.175),
    ] {
        assert!((at(ramp) - wanted).abs() < 0.001, "{ramp:?} {}", at(ramp));
    }
    // Clips start and end where they should with every ramp.
    for ramp in [SpeedRamp::Dip, SpeedRamp::Surge, SpeedRamp::SpeedUp] {
        assert!(played(ramp, 0.0).abs() < 1e-9);
        assert!((played(ramp, 0.999_999) - 1.0).abs() < 1e-4);
        assert!((played(ramp, 0.5) - 0.5).abs() < 1e-6 || ramp == SpeedRamp::SpeedUp);
    }
}

#[test]
fn the_moment_on_the_screen_is_found_and_heard_there() {
    let mut film = film(Vec::new());
    film.segments[1].source_first_frame = 200;
    film.segments[1].source_end_frame = 290;
    for ramp in [
        SpeedRamp::None,
        SpeedRamp::Dip,
        SpeedRamp::SpeedUp,
        SpeedRamp::Surge,
    ] {
        film.segments[1].ramp = ramp;
        for at in [1000, 1300, 1720, 1999] {
            let (media_id, frame) = shown(&film, at).unwrap();
            assert_eq!(media_id, MediaId(1));
            let back = shown_at(&film, &film.segments[1], frame).unwrap();
            assert!(back.abs_diff(at) <= 40, "{ramp:?} {at} {back}");
        }
    }
    assert_eq!(shot_shown(&film, 1500), Some((MediaId(1), 200, 290)));
    assert_eq!(shown(&film, 3000), None);
}

#[test]
fn a_place_is_filled_and_long_recordings_go_on() {
    let shot = |from, to| SoundPlace::Shot {
        media_id: MediaId(1),
        from,
        to,
    };
    // The three clips show the same place, so it is heard without a break.
    assert_eq!(
        places(&film(vec![sound(shot(120, 125), 9000, 0)])),
        [(0, 3000, 1000)]
    );
    assert!(places(&film(vec![sound(shot(130, 140), 9000, 0)])).is_empty());
    // A short recording is repeated with an overlap.
    let film_ = film(vec![sound(shot(0, 300), 1200, 0)]);
    let wanted = [(0, 1200, 1000), (900, 1200, 1000), (1800, 1200, 1000)];
    assert_eq!(places(&film_), wanted);

    let at = SoundPlace::Film {
        at_ms: 500,
        length_ms: 9000,
    };
    assert_eq!(places(&film(vec![sound(at, 9000, 0)])), [(500, 2500, 1000)]);
}

#[test]
fn music_is_cut_blended_and_silenced() {
    let part = |at_ms, file: Option<&str>, start_ms, blend_ms| MusicPart {
        at_ms,
        file_path: file.map(Into::into),
        start_ms,
        blend_ms,
        joined: false,
    };
    let music = BackgroundMusicSpec {
        file_path: "a.mp3".into(),
        start: SeqTime(705_600 * 4000),
        shape: MusicShape {
            parts: vec![
                part(1000, Some("b.mp3"), 7000, 400),
                part(2000, None, 0, 0),
                part(2500, Some("a.mp3"), 9000, 0),
                part(9000, Some("c.mp3"), 0, 0),
            ],
            ..MusicShape::default()
        },
        ..BackgroundMusicSpec::default()
    };
    let pieces: Vec<_> = music_pieces(&music, &(100..3100))
        .iter()
        .map(|p| {
            (
                p.file.to_string_lossy().into_owned(),
                p.start,
                p.at,
                p.length,
                p.fade_in,
                p.fade_out,
            )
        })
        .collect();
    assert_eq!(
        pieces,
        [
            ("a.mp3".to_owned(), 4000, 100, 1400, CLICK, 400),
            ("b.mp3".to_owned(), 7000, 1100, 1000, 400, CLICK),
            ("a.mp3".to_owned(), 9000, 2600, 500, CLICK, 0),
        ]
    );
}

#[test]
fn the_music_gives_way_to_a_sound() {
    let shape = MusicShape {
        volume: vec![VolumePoint {
            at_ms: 0,
            db_tenths: -20,
        }],
        ..MusicShape::default()
    };
    let one = Heard {
        sound: 1,
        at: 1000,
        length: 1000,
        duck_tenths: 60,
        pieces: Vec::new(),
    };
    let points = levels(&shape, &[one], &(0..3000));
    let at = |t: u32| {
        let i = points.partition_point(|p| p.0 <= t).max(1) - 1;
        let (a, b) = (points[i], points[(i + 1).min(points.len() - 1)]);
        let whole = i64::from((b.0 - a.0).max(1));
        i64::from(a.1) + i64::from(b.1 - a.1) * i64::from(t - a.0) / whole
    };
    assert_eq!(
        [0, 700, 1000, 1500, 2000, 2900].map(at),
        [-20, -20, -80, -80, -20, -20]
    );
    assert!(points.len() < 12, "{points:?}");
    assert!(volume(&levels(&MusicShape::default(), &[], &(0..3000))).is_none());
}

/// Loudness in decibels of a part of a 16-bit stereo WAV file.
fn loudness(wav: &[u8], from_ms: usize, to_ms: usize) -> f64 {
    let data = wav.windows(4).position(|w| w == b"data").unwrap() + 8;
    let bytes = &wav[data + from_ms * 192..data + to_ms * 192];
    let sum: f64 = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|b| f64::from(i16::from_le_bytes(*b)) / 32768.0)
        .map(|v| v * v)
        .sum();
    10.0 * (sum / (bytes.len() / 2) as f64 + 1e-12).log10()
}

#[test]
fn the_mix_sounds_as_planned() {
    let folder = std::env::temp_dir().join(format!("aero-sound-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    let tone = |name: &str, hertz: u32, seconds: u32| {
        let path = folder.join(name);
        let made = quiet_command("ffmpeg")
            .args(["-v", "error", "-y", "-f", "lavfi", "-i"])
            .arg(format!("sine=f={hertz}:r=48000:d={seconds},volume=9dB"))
            .args(["-ac", "2"])
            .arg(&path)
            .status();
        made.is_ok_and(|s| s.success()).then_some(path)
    };
    let (Some(tune), Some(car)) = (tone("tune.wav", 220, 20), tone("car.wav", 900, 12)) else {
        return; // no FFmpeg on this computer
    };
    let mut film = film(vec![Sound {
        file_path: car,
        file_ms: 12_000,
        db_tenths: 0,
        duck_tenths: 200,
        ..sound(moment(115), 400, 200)
    }]);
    // Only the second clip shows the moment.
    for i in [0, 2] {
        film.segments[i].source_first_frame = 200;
        film.segments[i].source_end_frame = 230;
    }
    let music = BackgroundMusicSpec {
        file_path: tune,
        shape: MusicShape {
            parts: vec![MusicPart {
                at_ms: 2400,
                file_path: None,
                start_ms: 0,
                blend_ms: 0,
                joined: false,
            }],
            volume: vec![VolumePoint {
                at_ms: 0,
                db_tenths: -60,
            }],
            ..MusicShape::default()
        },
        ..BackgroundMusicSpec::default()
    };
    let out = folder.join("film.wav");
    let mix = |sounds: Vec<Sound>, music: Option<&BackgroundMusicSpec>| {
        let film = RenderGraph {
            sounds,
            ..film.clone()
        };
        let missing = render_soundtrack(
            &SystemRunner,
            &film,
            &media(false),
            music,
            Path::new("ffmpeg"),
            &out,
            &CancellationToken::default(),
        )
        .unwrap();
        (missing, std::fs::read(&out).unwrap())
    };
    let near = |a: f64, b: f64| assert!((a - b).abs() < 1.0, "{a} is not {b}");

    // FFmpeg's sine is at -21 dB, 3 dB less in stereo; it was made 9 dB louder.
    let (missing, wav) = mix(film.sounds.clone(), None);
    assert_eq!(missing, 0);
    near(loudness(&wav, 1400, 1600), -15.0);
    assert!(loudness(&wav, 100, 1200) < -80.0 && loudness(&wav, 1800, 2900) < -80.0);

    let (_, wav) = mix(film.sounds.clone(), Some(&music));
    near(loudness(&wav, 200, 900), -21.0);
    near(loudness(&wav, 1400, 1600), -15.0);
    assert!(loudness(&wav, 2500, 2950) < -80.0);

    // A missing file is left out and counted.
    let gone = Sound {
        file_path: folder.join("gone.wav"),
        ..film.sounds[0].clone()
    };
    let (missing, wav) = mix(vec![gone], Some(&music));
    assert_eq!(missing, 1);
    near(loudness(&wav, 200, 900), -21.0);
    std::fs::remove_dir_all(&folder).unwrap();
}

#[test]
fn music_behind_a_wall_keeps_only_its_bass() {
    let folder = std::env::temp_dir().join(format!("aero-wall-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    let tune = folder.join("tune.wav");
    let made = quiet_command("ffmpeg")
        .args(["-v", "error", "-y", "-f", "lavfi", "-i"])
        .arg("aevalsrc='0.2*sin(2*PI*3000*t)|0.2*sin(2*PI*80*t)':s=48000:d=5")
        .arg(&tune)
        .status();
    if !made.is_ok_and(|s| s.success()) {
        return; // no FFmpeg on this computer
    }
    let mut shape = MusicShape {
        fade_out_ms: Some(0),
        ..MusicShape::default()
    };
    shape.set_muffled(1000, 2000, true);
    let music = BackgroundMusicSpec {
        file_path: tune,
        shape,
        ..BackgroundMusicSpec::default()
    };
    let out = folder.join("film.wav");
    let missing = render_soundtrack(
        &SystemRunner,
        &film(Vec::new()),
        &media(false),
        Some(&music),
        Path::new("ffmpeg"),
        &out,
        &CancellationToken::default(),
    )
    .unwrap();
    assert_eq!(missing, 0);
    let wav = std::fs::read(&out).unwrap();
    // High on the left, deep on the right.
    let ear = |side: usize, from_ms: usize, to_ms: usize| {
        let data = wav.windows(4).position(|w| w == b"data").unwrap() + 8;
        let part = &wav[data + from_ms * 192..data + to_ms * 192];
        let sum: f64 = part
            .as_chunks::<4>()
            .0
            .iter()
            .map(|f| f64::from(i16::from_le_bytes([f[side * 2], f[side * 2 + 1]])) / 32768.0)
            .map(|v| v * v)
            .sum();
        10.0 * (sum / (part.len() / 4) as f64 + 1e-12).log10()
    };
    let (open, behind, drop) = (ear(0, 300, 900), ear(0, 1300, 1950), ear(0, 2010, 2300));
    assert!(open - behind > 25.0, "{open} {behind}");
    assert!(
        (open - drop).abs() < 1.0,
        "it is back at once: {open} {drop}"
    );
    let deep = (ear(1, 300, 900), ear(1, 1300, 1950));
    assert!((deep.0 - deep.1).abs() < 2.0, "{deep:?}");
    let _ = std::fs::remove_dir_all(folder);
}

#[test]
fn a_typed_title_is_heard_in_the_mix() {
    let mut film_ = film(Vec::new());
    let mut title = aero_api::TimelineTitle {
        clip_id: ClipId(9),
        text: "Jar".into(),
        design: aero_core::style::TitleDesign {
            animation: aero_core::style::TitleAnimation::Typing,
            ..Default::default()
        },
        sequence_start: SeqTime(705_600_000),
        duration: SeqTime(2 * 705_600_000),
        protected: false,
    };
    film_.titles = vec![title.clone()];
    assert!(!is_needed(&film_, None), "nobody asked for the keys");
    title.design.keys = true;
    film_.titles = vec![title];
    assert!(is_needed(&film_, None));
    // The keys are no file of the person that could be missing.
    let (words, files) = recipe(&film_, &media(false), None);
    assert!(files.is_empty());
    assert!(words.contains("adelay=1000:all=1"), "{words}");
    // Other letters or another time make another mix.
    film_.titles[0].text = "Leto".into();
    assert_ne!(recipe(&film_, &media(false), None).0, words);

    let folder = std::env::temp_dir().join(format!("aero-keys-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    let path = folder.join("mix.wav");
    let missing = render_soundtrack(
        &SystemRunner,
        &film_,
        &media(false),
        None,
        Path::new("ffmpeg"),
        &path,
        &CancellationToken::default(),
    );
    let wav = std::fs::read(&path);
    let _ = std::fs::remove_dir_all(&folder);
    assert_eq!(missing.unwrap(), 0);
    let wav = wav.unwrap();
    assert!(loudness(&wav, 0, 990) < -90.0);
    assert!(loudness(&wav, 1000, 1300) > -40.0);
    assert!(loudness(&wav, 2000, 2900) < -80.0);
}
