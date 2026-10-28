//! Title card end-to-end: add a title clip, change its text, validate.
use aero_core::{
    command::{Command, compile},
    ids::{ClipId, ProjectId},
    model::{ClipContent, MediaRegistry, Project, T1, TitleStyle, TitleAlignX, TitleAlignY, validate},
    time::{FrameRate, SeqTime},
};

fn empty_project() -> (Project, MediaRegistry) {
    (
        Project::new_mvp(ProjectId(1), FrameRate::Fps30),
        MediaRegistry::default(),
    )
}

#[test]
fn add_title_clip_on_t1() {
    let (project, registry) = empty_project();
    let clip_id = ClipId(100);
    let cmd = Command::AddClip {
        track: T1,
        clip_id,
        content: ClipContent::Title {
            text: "Hello World".into(),
            style: Default::default(),
        },
        start: SeqTime(0),
        duration: SeqTime(5 * 705_600_000),
        protected: true,
    };
    let group = compile(&cmd, &project, &registry).expect("compile");
    let mut result = project.clone();
    group.apply(&mut result).expect("apply");
    validate(&result, &registry).expect("valid");

    let t1 = result.track(T1).expect("T1 exists");
    assert_eq!(t1.clips.len(), 1);
    let clip = t1.clips.get(&clip_id).expect("clip exists");
    assert_eq!(
        clip.content,
        ClipContent::Title {
            text: "Hello World".into(),
            style: Default::default(),
        }
    );
}

#[test]
fn set_title_text_updates_content() {
    let (project, registry) = empty_project();
    let clip_id = ClipId(100);
    let add = Command::AddClip {
        track: T1,
        clip_id,
        content: ClipContent::Title {
            text: "Original".into(),
            style: Default::default(),
        },
        start: SeqTime(0),
        duration: SeqTime(5 * 705_600_000),
        protected: true,
    };
    let group = compile(&add, &project, &registry).expect("compile add");
    let mut state = project.clone();
    group.apply(&mut state).expect("apply add");

    let set_text = Command::SetTitleText {
        clip: clip_id,
        text: "Updated Title".into(),
    };
    let group2 = compile(&set_text, &state, &registry).expect("compile set_text");
    group2.apply(&mut state).expect("apply set_text");
    validate(&state, &registry).expect("valid");

    let clip = state.find_clip(clip_id).expect("found").1;
    assert_eq!(
        clip.content,
        ClipContent::Title {
            text: "Updated Title".into(),
            style: Default::default(),
        }
    );
}

#[test]
fn title_clip_rejected_on_video_track() {
    let (project, registry) = empty_project();
    let clip_id = ClipId(100);
    let cmd = Command::AddClip {
        track: aero_core::model::V1,
        clip_id,
        content: ClipContent::Title {
            text: "Wrong track".into(),
            style: Default::default(),
        },
        start: SeqTime(0),
        duration: SeqTime(5 * 705_600_000),
        protected: true,
    };
    let err = compile(&cmd, &project, &registry).unwrap_err();
    let msg = err.to_string();
    assert!(
        msg.contains("not allowed on track") || msg.contains("Incompatible track"),
        "unexpected error: {msg}"
    );
}

#[test]
fn set_title_text_on_media_clip_is_no_change() {
    use aero_core::ids::MediaId;
    use aero_core::source::{ExactTime, SourceMap};
    use aero_core::time::SrcTime;

    let (mut project, mut registry) = empty_project();
    let media_id = MediaId(1);
    registry.insert(aero_core::model::MediaInfo {
        id: media_id,
        time_base: aero_core::time::Rational32::new(1, 30),
        available_start: SrcTime {
            ticks: 0,
            time_base: aero_core::time::Rational32::new(1, 30),
        },
        available_end: SrcTime {
            ticks: 300,
            time_base: aero_core::time::Rational32::new(1, 30),
        },
        has_video: true,
        has_audio: false,
    });
    let media_clip_id = ClipId(50);
    let add_media = Command::AddClip {
        track: aero_core::model::V1,
        clip_id: media_clip_id,
        content: ClipContent::Media {
            media: media_id,
            source: SourceMap {
                anchor: SrcTime {
                    ticks: 0,
                    time_base: aero_core::time::Rational32::new(1, 30),
                },
                offset: ExactTime::new(0, 1).unwrap(),
            },
        },
        start: SeqTime(0),
        duration: SeqTime(5 * 705_600_000),
        protected: true,
    };
    let group = compile(&add_media, &project, &registry).expect("compile");
    group.apply(&mut project).expect("apply");

    let set_text = Command::SetTitleText {
        clip: media_clip_id,
        text: "Should fail".into(),
    };
    let err = compile(&set_text, &project, &registry).unwrap_err();
    assert_eq!(err.to_string(), "command changes nothing");
}

#[test]
fn set_title_style_changes_font_size_color_and_alignment() {
    let (project, registry) = empty_project();
    let clip_id = ClipId(100);
    let add = Command::AddClip {
        track: T1,
        clip_id,
        content: ClipContent::Title {
            text: "Styled".into(),
            style: Default::default(),
        },
        start: SeqTime(0),
        duration: SeqTime(5 * 705_600_000),
        protected: true,
    };
    let group = compile(&add, &project, &registry).expect("compile add");
    let mut state = project.clone();
    group.apply(&mut state).expect("apply add");

    let custom_style = TitleStyle {
        font_size: 72,
        color: "FF0000".into(),
        align_x: TitleAlignX::Right,
        align_y: TitleAlignY::Bottom,
    };
    let set_style = Command::SetTitleStyle {
        clip: clip_id,
        style: custom_style.clone(),
    };
    let group2 = compile(&set_style, &state, &registry).expect("compile set_style");
    group2.apply(&mut state).expect("apply set_style");

    let clip = state.find_clip(clip_id).expect("found").1;
    assert_eq!(
        clip.content,
        ClipContent::Title {
            text: "Styled".into(),
            style: custom_style,
        }
    );
}

#[test]
fn set_title_style_clamps_font_size_and_sanitizes_color() {
    let (project, registry) = empty_project();
    let clip_id = ClipId(100);
    let add = Command::AddClip {
        track: T1,
        clip_id,
        content: ClipContent::Title {
            text: "Validate".into(),
            style: Default::default(),
        },
        start: SeqTime(0),
        duration: SeqTime(5 * 705_600_000),
        protected: true,
    };
    let group = compile(&add, &project, &registry).expect("compile add");
    let mut state = project.clone();
    group.apply(&mut state).expect("apply add");

    let dangerous_style = TitleStyle {
        font_size: 999,
        color: "#FF0000;evil".into(),
        align_x: TitleAlignX::Left,
        align_y: TitleAlignY::Top,
    };
    let set_style = Command::SetTitleStyle {
        clip: clip_id,
        style: dangerous_style,
    };
    let group2 = compile(&set_style, &state, &registry).expect("compile set_style");
    group2.apply(&mut state).expect("apply set_style");

    let clip = state.find_clip(clip_id).expect("found").1;
    match &clip.content {
        ClipContent::Title { style, .. } => {
            assert_eq!(style.font_size, 200);
            assert_eq!(style.color, "FF0000evil");
            assert_eq!(style.align_x, TitleAlignX::Left);
            assert_eq!(style.align_y, TitleAlignY::Top);
        }
        _ => panic!("expected Title content"),
    }
}

#[test]
fn set_title_style_on_media_clip_is_no_change() {
    use aero_core::ids::MediaId;
    use aero_core::source::{ExactTime, SourceMap};
    use aero_core::time::SrcTime;

    let (mut project, mut registry) = empty_project();
    let media_id = MediaId(1);
    registry.insert(aero_core::model::MediaInfo {
        id: media_id,
        time_base: aero_core::time::Rational32::new(1, 30),
        available_start: SrcTime {
            ticks: 0,
            time_base: aero_core::time::Rational32::new(1, 30),
        },
        available_end: SrcTime {
            ticks: 300,
            time_base: aero_core::time::Rational32::new(1, 30),
        },
        has_video: true,
        has_audio: false,
    });
    let media_clip_id = ClipId(50);
    let add_media = Command::AddClip {
        track: aero_core::model::V1,
        clip_id: media_clip_id,
        content: ClipContent::Media {
            media: media_id,
            source: SourceMap {
                anchor: SrcTime {
                    ticks: 0,
                    time_base: aero_core::time::Rational32::new(1, 30),
                },
                offset: ExactTime::new(0, 1).unwrap(),
            },
        },
        start: SeqTime(0),
        duration: SeqTime(5 * 705_600_000),
        protected: true,
    };
    let group = compile(&add_media, &project, &registry).expect("compile");
    group.apply(&mut project).expect("apply");

    let set_style = Command::SetTitleStyle {
        clip: media_clip_id,
        style: Default::default(),
    };
    let err = compile(&set_style, &project, &registry).unwrap_err();
    assert_eq!(err.to_string(), "command changes nothing");
}
