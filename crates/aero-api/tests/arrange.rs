//! The whole film in one piece, the way the editor hands it over.
use aero_api::{
    ArrangedClip, ArrangedMusic, ArrangedPart, ArrangedTitle, Arrangement, EditRequest,
    MediaDescriptor, MediaRole, ProjectSession, Resolution, SessionError,
};
use aero_core::{
    graphic::{Graphic, GraphicKind, GraphicPlace},
    history::Rev,
    ids::{ClipId, MediaId, ProjectId},
    model::{CreativeLook, TransitionKind},
    sound::{MusicPart, MusicShape, Sound, SoundPlace, VolumePoint},
    source::ExactTime,
    style::{
        ClipEffect, ClipMotion, ColorAdjust, Finish, SpeedRamp, TitleDesign, TitlePosition,
        TitleStyle,
    },
    time::{FrameRate, Rational32, SeqRange, SeqTime, SrcTime},
};

fn session() -> ProjectSession {
    let mut s = ProjectSession::new(
        ProjectId(1),
        FrameRate::Fps29_97,
        Resolution {
            width: 1920,
            height: 1080,
        },
    );
    for (id, rate) in [
        (1, Rational32::new(30_000, 1001)),
        (2, Rational32::new(60_000, 1001)),
    ] {
        let base = Rational32::new(rate.den, rate.num);
        s.register_media(MediaDescriptor {
            id: MediaId(id),
            original_path: format!("{id}.mp4").into(),
            proxy_path: None,
            frame_rate: rate,
            time_base: base,
            frame_count: 900,
            duration: SrcTime::new(900, base),
            resolution: Resolution {
                width: 3840,
                height: 2160,
            },
            has_audio: true,
            dji_summary: None,
            filmed_on: None,
            srt_path: None,
            role: Default::default(),
        })
        .unwrap();
    }
    s
}

fn shot(id: u64, media: u64, from: u32, frames: u32) -> ArrangedClip {
    ArrangedClip {
        clip_id: ClipId(id),
        media_id: MediaId(media),
        from,
        frames,
        speed_pct: 100,
        ramp: SpeedRamp::None,
        motion: ClipMotion::None,
        effect: Default::default(),
        effect_part: None,
        look: CreativeLook::None,
        adjust: ColorAdjust::default(),
        transition_frames: 0,
        transition_kind: TransitionKind::Fade,
        protected: false,
    }
}

fn title(id: u64, at: u32, position: TitlePosition) -> ArrangedTitle {
    ArrangedTitle {
        clip_id: ClipId(id),
        text: "Nad strechami".into(),
        design: TitleDesign {
            position,
            ..TitleDesign::default()
        },
        at,
        frames: 60,
        protected: false,
    }
}

fn film(clips: Vec<ArrangedClip>) -> Arrangement {
    Arrangement {
        clips,
        titles: Vec::new(),
        look: CreativeLook::None,
        adjust: ColorAdjust::default(),
        finish: Finish::default(),
        music: None,
        sounds: Vec::new(),
        graphics: Vec::new(),
    }
}

/// What the film is like now, as the editor would send it back.
fn now(s: &ProjectSession) -> Vec<(u64, i64, i64, u16, bool)> {
    let frame = FrameRate::Fps29_97.frame_flicks();
    s.timeline_view()
        .unwrap()
        .clips
        .iter()
        .map(|c| {
            (
                c.clip_id.0,
                c.sequence_start.0 / frame,
                c.duration.0 / frame,
                c.speed_pct,
                c.protected,
            )
        })
        .collect()
}

#[test]
fn a_whole_film_is_one_step_that_can_be_taken_back() {
    let mut s = session();
    let mut wanted = film(vec![
        shot(1, 1, 30, 90),
        shot(2, 2, 100, 60),
        shot(3, 1, 300, 45),
    ]);
    wanted.titles = vec![title(4, 10, TitlePosition::Center)];
    wanted.look = CreativeLook::GoldenHour;
    wanted.finish.grain = 12;
    wanted.music = Some(ArrangedMusic {
        file_path: "hudba.mp3".into(),
        volume_db: -3.0,
        start_ms: 7012,
        ..ArrangedMusic::default()
    });
    let rev = s.arrange(Rev(0), &wanted).unwrap();
    assert_eq!(rev, Rev(1));
    assert_eq!(
        now(&s),
        [
            (1, 0, 90, 100, false),
            (2, 90, 60, 100, false),
            (3, 150, 45, 100, false)
        ]
    );
    let view = s.timeline_view().unwrap();
    // Frame 100 of a 59.94 fps video.
    assert_eq!(
        view.clips[1].source_in,
        ExactTime::new(1001 * 100, 60_000).unwrap()
    );
    assert_eq!(view.titles.len(), 1);
    assert_eq!(view.style.music.unwrap().start, SeqTime(7012 * 705_600));
    // The same film again is no step at all.
    assert_eq!(s.arrange(rev, &wanted).unwrap(), rev);
    s.undo(rev).unwrap();
    assert!(s.timeline_view().unwrap().clips.is_empty());
    assert_eq!(s.look(), CreativeLook::None);
}

#[test]
fn what_the_person_changes_is_theirs_and_the_rest_only_moves() {
    let mut s = session();
    let mut wanted = film(vec![
        shot(1, 1, 0, 90),
        shot(2, 1, 200, 60),
        shot(3, 1, 300, 45),
    ]);
    let rev = s.arrange(Rev(0), &wanted).unwrap();
    wanted.clips[0].frames = 50;
    wanted.clips[2].speed_pct = 200;
    wanted.clips[2].ramp = SpeedRamp::SpeedUp;
    let rev = s.arrange(rev, &wanted).unwrap();
    assert_eq!(
        now(&s),
        [
            (1, 0, 50, 100, true),
            (2, 50, 60, 100, false),
            (3, 110, 45, 200, true)
        ]
    );
    // Unlocking is a change like any other, but does not lock again.
    for clip in &mut wanted.clips {
        clip.protected = false;
    }
    let rev = s.arrange(rev, &wanted).unwrap();
    assert!(now(&s).iter().all(|c| !c.4));
    // What the program changes on its own is nobody's work.
    wanted.clips[1].transition_frames = 20;
    wanted.clips[1].transition_kind = TransitionKind::Lens;
    let rev = s.arrange_by_program(rev, &wanted).unwrap();
    assert!(now(&s).iter().all(|c| !c.4));
    wanted.clips[1].transition_frames = 10;
    s.arrange(rev, &wanted).unwrap();
    assert!(now(&s)[1].4);
}

#[test]
fn a_start_between_two_frames_stays_where_it_was() {
    let mut s = session();
    s.apply(
        Rev(0),
        EditRequest::Append {
            clip_id: ClipId(1),
            media_id: MediaId(1),
            // A half frame in, as a cut in a faster video can be.
            source_in: ExactTime::new(1001 * 21, 60_000).unwrap(),
            source_out: ExactTime::new(1001 * 201, 60_000).unwrap(),
        },
    )
    .unwrap();
    let mut wanted = film(vec![shot(1, 1, 11, 90)]);
    wanted.clips[0].protected = true;
    assert_eq!(s.arrange(Rev(1), &wanted).unwrap(), Rev(1));
    wanted.clips[0].frames = 60;
    s.arrange(Rev(1), &wanted).unwrap();
    let clip = &s.timeline_view().unwrap().clips[0];
    assert_eq!(clip.source_in, ExactTime::new(1001 * 21, 60_000).unwrap());
}

#[test]
fn an_impossible_film_changes_nothing() {
    let mut s = session();
    let good = film(vec![shot(1, 1, 0, 90)]);
    let rev = s.arrange(Rev(0), &good).unwrap();
    let mut long = good.clone();
    long.clips[0].frames = 901;
    assert!(matches!(s.arrange(rev, &long), Err(SessionError::Batch(_))));
    let twice = film(vec![shot(1, 1, 0, 90), shot(1, 1, 100, 90)]);
    assert!(s.arrange(rev, &twice).is_err());
    let mut unknown = good.clone();
    unknown.clips[0].media_id = MediaId(9);
    assert!(matches!(
        s.arrange(rev, &unknown),
        Err(SessionError::UnknownMedia(_))
    ));
    assert!(matches!(
        s.arrange(Rev(7), &good),
        Err(SessionError::StaleRevision { .. })
    ));
    assert_eq!(now(&s).len(), 1);
}

#[test]
fn two_titles_can_be_on_screen_in_different_places() {
    let mut s = session();
    let mut wanted = film(vec![shot(1, 1, 0, 300)]);
    wanted.titles = vec![
        title(2, 10, TitlePosition::Center),
        title(3, 30, TitlePosition::LowerLeft),
    ];
    let rev = s.arrange(Rev(0), &wanted).unwrap();
    assert_eq!(s.timeline_view().unwrap().titles.len(), 2);
    wanted.titles[1].design.position = TitlePosition::Center;
    assert!(s.arrange(rev, &wanted).is_err());
    // One after the other the place does not matter.
    wanted.titles[1].at = 70;
    s.arrange(rev, &wanted).unwrap();
}

#[test]
fn an_opening_and_a_closing_stand_around_a_film_that_can_be_made_anew() {
    let mut s = session();
    let video = s.media_list()[1].clone();
    for (id, role) in [(8, MediaRole::Intro), (9, MediaRole::Outro)] {
        let ready = MediaDescriptor {
            id: MediaId(id),
            role,
            ..video.clone()
        };
        s.register_media(ready).unwrap();
    }
    let mut wanted = film(vec![
        shot(1, 8, 0, 90),
        shot(2, 1, 0, 100),
        shot(3, 2, 0, 100),
        shot(4, 9, 0, 60),
    ]);
    wanted.clips[1].transition_frames = 10;
    wanted.titles = vec![
        title(5, 20, TitlePosition::Center),
        title(6, 120, TitlePosition::Center),
        title(7, 290, TitlePosition::Center),
    ];
    let rev = s.arrange(Rev(0), &wanted).unwrap();
    // Handed back unchanged it changes nothing.
    let whole = s.arrangement().unwrap();
    assert_eq!(s.arrange(rev, &whole).unwrap(), rev);

    let (body, edges) = whole.without_edges(s.media_list());
    let ids = |clips: &[ArrangedClip]| clips.iter().map(|c| c.clip_id.0).collect::<Vec<_>>();
    assert_eq!(
        (ids(&edges.intro), ids(&body.clips), ids(&edges.outro)),
        (vec![1], vec![2, 3], vec![4])
    );
    assert_eq!(body.clips[0].transition_frames, 0);
    let at = |titles: &[ArrangedTitle]| titles.iter().map(|t| t.at).collect::<Vec<_>>();
    assert_eq!(
        (
            at(&edges.intro_titles),
            at(&body.titles),
            at(&edges.outro_titles)
        ),
        (vec![20], vec![30], vec![0])
    );
    assert_eq!(body.own_work(), 0);
    let mut marked = body.clone();
    let graphic = |id, kind, place| Graphic {
        id,
        kind,
        text: "Dvor".into(),
        subtitle: String::new(),
        style: TitleStyle::Caption,
        font: String::new(),
        size: Default::default(),
        color: Default::default(),
        reach: 600,
        spots: Vec::new(),
        place,
        protected: true,
    };
    // A mark in a video goes with it, a name over the film is in danger.
    marked.graphics = vec![
        graphic(
            1,
            GraphicKind::Pin,
            GraphicPlace::Shot {
                media_id: MediaId(1),
                from: 0,
                to: 30,
                keys: Vec::new(),
            },
        ),
        graphic(
            2,
            GraphicKind::Bar,
            GraphicPlace::Film {
                at_ms: 0,
                length_ms: 500,
            },
        ),
    ];
    assert_eq!(marked.own_work(), 1);

    // A shorter film between the same edges.
    let mut other = film(vec![shot(12, 1, 0, 50)]);
    other.titles = vec![title(13, 10, TitlePosition::Center)];
    let rev = s.arrange(rev, &other.with_edges(edges)).unwrap();
    let view = s.arrangement().unwrap();
    assert_eq!(ids(&view.clips), [1, 12, 4]);
    // The new first shot comes out of the opening the way the old one did.
    assert_eq!(view.clips[1].transition_frames, 10);
    let mut starts = at(&view.titles);
    starts.sort_unstable();
    assert_eq!(starts, [20, 100, 140]);
    s.undo(rev).unwrap();
    assert_eq!(ids(&s.arrangement().unwrap().clips), [1, 2, 3, 4]);
}

#[test]
fn sounds_and_the_shape_of_the_music_are_part_of_the_film() {
    let mut s = session();
    let mut wanted = film(vec![shot(1, 1, 30, 90), shot(2, 2, 100, 60)]);
    wanted.music = Some(ArrangedMusic {
        file_path: "hudba.mp3".into(),
        shape: MusicShape {
            volume: vec![VolumePoint {
                at_ms: 1500,
                db_tenths: -80,
            }],
            parts: vec![MusicPart {
                at_ms: 2000,
                file_path: None,
                start_ms: 0,
                blend_ms: 300,
                joined: false,
            }],
            ..MusicShape::default()
        },
        ..ArrangedMusic::default()
    });
    wanted.sounds = vec![Sound {
        id: 1,
        name: "auto".into(),
        file_path: "auto.wav".into(),
        file_ms: 4000,
        start_ms: 0,
        length_ms: 4000,
        cue_ms: 1800,
        place: SoundPlace::Moment {
            media_id: MediaId(1),
            frame: 60,
        },
        db_tenths: 0,
        side: 0,
        fade_in_ms: 0,
        fade_out_ms: 0,
        duck_tenths: 40,
        protected: false,
    }];
    let rev = s.arrange(Rev(0), &wanted).unwrap();
    assert_eq!(s.arrangement().unwrap(), wanted);
    assert_eq!(s.arrange(rev, &wanted).unwrap(), rev);

    // What the person changes is theirs, and automatic edits leave it alone.
    wanted.sounds[0].db_tenths = -60;
    let rev = s.arrange(rev, &wanted).unwrap();
    assert!(s.sounds()[0].protected);
    let clear = EditRequest::SetSounds { sounds: Vec::new() };
    assert!(s.apply_automatic_batch(rev, vec![clear.clone()]).is_err());
    let rev = s.apply(rev, clear).unwrap();
    assert!(s.sounds().is_empty());
    let rev = s.undo(rev).unwrap();
    assert_eq!(s.sounds()[0].db_tenths, -60);

    // A video that is not in the project cannot sound.
    wanted.sounds[0].place = SoundPlace::Moment {
        media_id: MediaId(77),
        frame: 0,
    };
    assert!(s.arrange(rev, &wanted).is_err());
}

#[test]
fn an_effect_on_a_part_of_a_shot_comes_back_as_it_was_given() {
    let mut s = session();
    let mut dreamy = shot(1, 1, 100, 60);
    dreamy.effect = ClipEffect::Dream;
    dreamy.effect_part = Some(ArrangedPart {
        from: 15,
        frames: 30,
    });
    let wanted = film(vec![dreamy, shot(2, 1, 300, 45)]);
    let rev = s.arrange(Rev(0), &wanted).unwrap();
    let frame = FrameRate::Fps29_97.frame_flicks();
    let clips = s.timeline_view().unwrap().clips;
    assert_eq!(
        clips[0].effect_range,
        Some(SeqRange::new(SeqTime(15 * frame), SeqTime(45 * frame)))
    );
    assert_eq!(clips[1].effect_range, None);
    // The same film again is no step at all.
    assert_eq!(s.arrange(rev, &wanted).unwrap(), rev);
}
