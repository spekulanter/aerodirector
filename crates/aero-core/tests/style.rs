//! Speed ramps, digital moves, colour adjustments, the finishing pass and
//! titles: every one is a validated, undoable edit that survives a save.

use aero_core::{
    command::{Command, CommandError, Edge},
    graphic::Spot,
    history::Branch,
    ids::{ClipId, DraftId, MediaId, ProjectId},
    model::{
        ClipContent, CreativeLook, MediaInfo, MediaRegistry, Project, T1, TransitionKind, V1,
        ValidationError,
    },
    snapshot::{canonical_bytes, from_canonical_bytes},
    source::SourceMap,
    style::{
        Bars, ClipEffect, ClipMotion, Closer, CloserWay, ColorAdjust, Finish, SpeedRamp,
        TitleAnimation, TitleDecor, TitleDesign, TitlePosition, TitleRow, TitleStyle,
    },
    time::{FrameRate, Rational32, SeqRange, SeqTime, SrcTime},
};

/// One frame at 24 fps, in flicks.
const FRAME: i64 = 29_400_000;

fn media() -> MediaRegistry {
    let time_base = Rational32::new(1, 24);
    let mut registry = MediaRegistry::default();
    registry.insert(MediaInfo {
        id: MediaId(1),
        time_base,
        available_start: SrcTime::new(0, time_base),
        available_end: SrcTime::new(2400, time_base),
        has_video: true,
        has_audio: false,
    });
    registry
}

fn shot() -> Command {
    Command::AddClip {
        track: V1,
        clip_id: ClipId(1),
        content: ClipContent::Media {
            media: MediaId(1),
            source: SourceMap::new(SrcTime::new(0, Rational32::new(1, 24))),
        },
        start: SeqTime::ZERO,
        duration: SeqTime(96 * FRAME),
        protected: true,
    }
}

fn title(text: &str, design: TitleDesign) -> Command {
    Command::AddClip {
        track: T1,
        clip_id: ClipId(9),
        content: ClipContent::Title {
            text: text.to_owned(),
            design,
        },
        start: SeqTime(12 * FRAME),
        duration: SeqTime(48 * FRAME),
        protected: true,
    }
}

fn run(branch: &mut Branch, commands: Vec<Command>) -> Result<(), String> {
    let media = media();
    let mut draft = branch.create_draft(DraftId(77));
    draft
        .apply(draft.head(), commands, &media)
        .map_err(|e| e.to_string())?;
    branch.accept(&draft, &media).map_err(|e| e.to_string())?;
    Ok(())
}

fn branch() -> Branch {
    let project = Project::new_mvp(ProjectId(1), FrameRate::Fps24);
    let mut branch = Branch::new(project, &media()).unwrap();
    run(&mut branch, vec![shot()]).unwrap();
    branch
}

#[test]
fn every_effect_is_one_undoable_edit_and_survives_a_save() {
    let mut branch = branch();
    let plain = branch.project().clone();
    let adjust = ColorAdjust {
        exposure: 12,
        temperature: -30,
        ..ColorAdjust::default()
    };
    let finish = Finish {
        look_strength: 70,
        grain: 20,
        vignette: 30,
        bars: Bars::Cinema,
        fade_in_frames: 24,
        fade_out_frames: 48,
    };
    let design = TitleDesign {
        subtitle: "leto 2026".into(),
        style: TitleStyle::Elegant,
        position: TitlePosition::LowerLeft,
        animation: TitleAnimation::Typing,
        ..TitleDesign::default()
    };
    let commands = vec![
        Command::SetSpeedRamp {
            clip: ClipId(1),
            ramp: SpeedRamp::SpeedUp,
        },
        Command::SetMotion {
            clip: ClipId(1),
            motion: ClipMotion::PushIn,
        },
        Command::SetEffect {
            clip: ClipId(1),
            effect: ClipEffect::Miniature,
            range: None,
        },
        Command::SetClipAdjust {
            clip: ClipId(1),
            adjust,
        },
        Command::SetAdjust { adjust },
        Command::SetFinish { finish },
        title("Západ nad jazerom", design.clone()),
    ];
    let count = commands.len();
    for command in commands {
        run(&mut branch, vec![command]).unwrap();
    }
    let styled = branch.project().clone();
    let (_, clip) = styled.find_clip(ClipId(1)).unwrap();
    assert_eq!(
        (clip.ramp, clip.motion, clip.effect, clip.adjust),
        (
            SpeedRamp::SpeedUp,
            ClipMotion::PushIn,
            ClipEffect::Miniature,
            adjust
        )
    );
    assert_eq!((styled.adjust, styled.finish), (adjust, finish));
    let (track, clip) = styled.find_clip(ClipId(9)).unwrap();
    assert_eq!(track.id, T1);
    assert_eq!(
        clip.content,
        ClipContent::Title {
            text: "Západ nad jazerom".into(),
            design
        }
    );
    assert_eq!(
        from_canonical_bytes(&canonical_bytes(&styled)).unwrap(),
        styled
    );
    for _ in 0..count {
        branch.undo(&media()).unwrap();
    }
    assert_eq!(*branch.project(), plain);
}

#[test]
fn an_unstyled_project_is_stored_exactly_as_before() {
    let text = String::from_utf8(canonical_bytes(branch().project())).unwrap();
    for field in ["ramp", "motion", "adjust", "finish", "design"] {
        assert!(!text.contains(field), "{field} in {text}");
    }
}

#[test]
fn bad_values_are_refused() {
    let mut branch = branch();
    let before = branch.project().clone();
    let bad = ColorAdjust {
        contrast: 120,
        ..ColorAdjust::default()
    };
    for command in [
        Command::SetClipAdjust {
            clip: ClipId(1),
            adjust: bad,
        },
        Command::SetAdjust { adjust: bad },
        Command::SetFinish {
            finish: Finish {
                vignette: 101,
                ..Finish::default()
            },
        },
        title("  ", TitleDesign::default()),
        title("a\u{7}b", TitleDesign::default()),
        title(&"x".repeat(121), TitleDesign::default()),
        Command::SetBackgroundMusic {
            file_path: Some("a.mp3".into()),
            volume_db: 0.0,
            start: SeqTime(-1),
            shape: Default::default(),
        },
    ] {
        assert!(run(&mut branch, vec![command]).is_err());
    }
    assert_eq!(*branch.project(), before);
}

#[test]
fn shot_effects_do_not_apply_to_titles() {
    let mut branch = branch();
    run(&mut branch, vec![title("Ahoj", TitleDesign::default())]).unwrap();
    let error = aero_core::command::compile(
        &Command::SetMotion {
            clip: ClipId(9),
            motion: ClipMotion::PushIn,
        },
        branch.project(),
        &media(),
    )
    .unwrap_err();
    assert_eq!(error, CommandError::NotAShot(ClipId(9)));
    assert_eq!(
        aero_core::command::compile(
            &title("", TitleDesign::default()),
            Branch::new(
                Project::new_mvp(ProjectId(2), FrameRate::Fps24),
                &MediaRegistry::default()
            )
            .unwrap()
            .project(),
            &media(),
        )
        .unwrap_err(),
        CommandError::Invalid(ValidationError::InvalidTitle { clip: ClipId(9) })
    );
}

#[test]
fn a_split_keeps_the_look_and_drops_the_ramp() {
    let mut branch = branch();
    run(
        &mut branch,
        vec![
            Command::SetClipLook {
                clip: ClipId(1),
                look: CreativeLook::GoldenHour,
            },
            Command::SetMotion {
                clip: ClipId(1),
                motion: ClipMotion::DriftLeft,
            },
            Command::SetSpeedRamp {
                clip: ClipId(1),
                ramp: SpeedRamp::SlowDown,
            },
            Command::SetTransition {
                clip: ClipId(1),
                frames: 12,
                kind: TransitionKind::FadeBlack,
            },
            Command::SplitClip {
                clip: ClipId(1),
                at: SeqTime(48 * FRAME),
                new_clip_id: ClipId(2),
            },
        ],
    )
    .unwrap();
    let left = branch.project().find_clip(ClipId(1)).unwrap().1;
    let right = branch.project().find_clip(ClipId(2)).unwrap().1;
    for clip in [left, right] {
        assert_eq!(clip.look, CreativeLook::GoldenHour);
        assert_eq!(clip.motion, ClipMotion::DriftLeft);
        assert_eq!(clip.ramp, SpeedRamp::None);
    }
    assert_eq!(
        (left.transition_in_frames, right.transition_in_frames),
        (12, 0)
    );
}

#[test]
fn a_marked_place_is_checked_saved_and_reached_once() {
    let closer = Closer {
        spot: Spot { x: 7000, y: 3000 },
        zoom: 180,
        way: CloserWay::Return,
        quick: false,
    };
    let go = |closer| Command::SetMotion {
        clip: ClipId(1),
        motion: ClipMotion::To(closer),
    };
    let mut branch = branch();
    for wrong in [
        Closer { zoom: 90, ..closer },
        Closer {
            zoom: 900,
            ..closer
        },
        Closer {
            spot: Spot { x: 10_001, y: 0 },
            ..closer
        },
    ] {
        assert!(run(&mut branch, vec![go(wrong)]).is_err());
    }
    let split = Command::SplitClip {
        clip: ClipId(1),
        at: SeqTime(48 * FRAME),
        new_clip_id: ClipId(2),
    };
    run(&mut branch, vec![go(closer), split]).unwrap();
    let bytes = canonical_bytes(branch.project());
    let project = from_canonical_bytes(&bytes).unwrap();
    // There in the first part, back in the second.
    for (id, way) in [(1, CloserWay::In), (2, CloserWay::Out)] {
        let clip = project.find_clip(ClipId(id)).unwrap().1;
        assert_eq!(clip.motion, ClipMotion::To(Closer { way, ..closer }));
    }
}

#[test]
fn a_decorated_title_brings_what_suits_it() {
    let calendar = TitleDecor::Calendar.design("5. jún 2020");
    assert_eq!(
        (calendar.note.as_str(), calendar.subtitle.as_str()),
        ("5. jún 2020", "")
    );
    // A place is no day, and a diary has no other place for one.
    assert_eq!(TitleDecor::Lines.design("Tatry").subtitle, "Tatry");
    assert_eq!(TitleDecor::Diary.design("leto 2020").subtitle, "leto 2020");
    for decor in TitleDecor::ALL {
        assert!(decor.design("2020").is_valid(), "{decor:?}");
        assert_eq!(TitleDecor::from_name(decor.name()), Some(decor));
        assert_eq!(
            serde_json::to_value(decor).unwrap().as_str(),
            Some(decor.name())
        );
    }
}

#[test]
fn a_title_stays_in_the_picture_and_its_rows_are_short() {
    let row = |value: &str| TitleRow {
        name: "Dron".into(),
        value: value.into(),
    };
    let credits = TitleDesign {
        rows: vec![row("Mini 3"), row("")],
        spot: Some(Spot { x: 0, y: 10_000 }),
        ..TitleDecor::Credits.design("")
    };
    assert!(credits.is_valid());
    let outside = TitleDesign {
        spot: Some(Spot { x: -1, y: 5000 }),
        ..credits.clone()
    };
    let long = TitleDesign {
        rows: vec![row(&"a".repeat(61))],
        ..credits.clone()
    };
    let many = TitleDesign {
        rows: vec![row("Mini 3"); 9],
        ..credits.clone()
    };
    let lines = TitleDesign {
        note: "dva\nriadky".into(),
        ..credits
    };
    for wrong in [outside, long, many, lines] {
        assert!(!wrong.is_valid(), "{wrong:?}");
    }
    // Films from before know nothing of it, and a plain title says nothing.
    let old: TitleDesign = serde_json::from_str(r#"{"style":"bold"}"#).unwrap();
    assert_eq!((old.decor, old.spot), (TitleDecor::None, None));
    assert!(!serde_json::to_string(&old).unwrap().contains("decor"));
}

#[test]
fn an_effect_lasts_for_a_part_of_a_clip_and_stays_on_its_pictures() {
    let frames = |from: i64, to: i64| SeqRange::new(SeqTime(from * FRAME), SeqTime(to * FRAME));
    let set = |effect, range| Command::SetEffect {
        clip: ClipId(1),
        effect,
        range,
    };
    let trim = |edge, by: i64| Command::TrimClip {
        clip: ClipId(1),
        edge,
        delta: SeqTime(by * FRAME),
    };
    let of = |branch: &Branch, id| {
        let (_, clip) = branch.project().find_clip(ClipId(id)).unwrap();
        (clip.effect, clip.effect_range)
    };
    let dream = ClipEffect::Dream;
    let mut film = branch();
    run(&mut film, vec![set(dream, Some(frames(24, 72)))]).unwrap();
    assert_eq!(of(&film, 1), (dream, Some(frames(24, 72))));
    let saved = canonical_bytes(film.project());
    assert_eq!(&from_canonical_bytes(&saved).unwrap(), film.project());

    // Another start of the clip: the same pictures have it.
    run(&mut film, vec![trim(Edge::In, 12)]).unwrap();
    assert_eq!(of(&film, 1), (dream, Some(frames(12, 60))));
    run(&mut film, vec![trim(Edge::Out, -34)]).unwrap();
    assert_eq!(of(&film, 1), (dream, Some(frames(12, 50))));
    // It reaches the end now and goes on reaching it.
    run(&mut film, vec![trim(Edge::Out, 10)]).unwrap();
    assert_eq!(of(&film, 1), (dream, Some(frames(12, 60))));
    // Both halves have their share; one without it has no effect.
    let split = |at: i64, new: u64| Command::SplitClip {
        clip: ClipId(if new == 2 { 1 } else { 2 }),
        at: SeqTime(at * FRAME),
        new_clip_id: ClipId(new),
    };
    run(&mut film, vec![split(30, 2)]).unwrap();
    assert_eq!(of(&film, 1), (dream, Some(frames(12, 30))));
    assert_eq!(of(&film, 2), (dream, None), "all of the second half");
    run(&mut film, vec![trim(Edge::Out, -18)]).unwrap();
    assert_eq!(of(&film, 1), (ClipEffect::None, None));

    // All of the clip needs no part, and impossible parts are refused.
    let mut film = branch();
    run(&mut film, vec![set(dream, Some(frames(0, 96)))]).unwrap();
    assert_eq!(of(&film, 1), (dream, None));
    for (effect, range) in [
        (dream, frames(24, 97)),
        (dream, frames(-1, 50)),
        (dream, frames(24, 27)),
        (dream, SeqRange::new(SeqTime(1), SeqTime(40 * FRAME))),
        (ClipEffect::None, frames(24, 72)),
        (ClipEffect::Pulse, frames(24, 72)),
    ] {
        let refused = run(&mut film, vec![set(effect, Some(range))]);
        assert!(refused.is_err(), "{effect:?} {range:?}");
    }
    assert_eq!(of(&film, 1), (dream, None));
}
