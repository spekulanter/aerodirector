use super::*;
use crate::{BackgroundMusicSpec, OutputResolution, filter_script, filter_script_with_bgm};
use aero_api::{Resolution, TimelineTitle};
use aero_core::{
    ids::ClipId,
    model::{CreativeLook, TransitionKind},
    source::ExactTime,
    style::{ColorAdjust, Finish, TitleDesign},
    time::{FrameRate, SeqTime, SrcTime},
};
use std::path::PathBuf;

const FRAME: i64 = 23_520_000;

/// A 30-frame clip at 30 fps from the middle of a 300-frame source.
pub(crate) fn segment(index: i64, transition: u64) -> RenderSegment {
    assert_eq!(FRAME, FrameRate::Fps30.frame_flicks());
    RenderSegment {
        clip_id: ClipId(1),
        media_id: MediaId(1),
        source_in: ExactTime::new(100, 30).unwrap(),
        source_out: ExactTime::new(130, 30).unwrap(),
        seq_start: SeqTime(index * 30 * FRAME),
        duration: SeqTime(30 * FRAME),
        source_first_frame: 100,
        source_end_frame: 130,
        source_spare: ExactTime::ZERO,
        sequence_first_frame: index * 30,
        frame_count: 30,
        speed_pct: 100,
        muted: false,
        audio_gain_db: 0.0,
        audio_fade_in: SeqTime::ZERO,
        audio_fade_out: SeqTime::ZERO,
        transition_in_frames: transition,
        transition_kind: TransitionKind::WipeLeft,
        look: CreativeLook::None,
        ramp: SpeedRamp::None,
        motion: ClipMotion::None,
        effect: ClipEffect::None,
        effect_range: None,
        adjust: ColorAdjust::default(),
        focus: 500,
    }
}

pub(crate) fn graph(segments: Vec<RenderSegment>) -> RenderGraph {
    RenderGraph {
        frame_rate: Rational32::new(30, 1),
        resolution: OutputResolution {
            width: 64,
            height: 36,
        },
        total_frames: segments.iter().map(|s| s.frame_count).sum(),
        segments,
        look: CreativeLook::None,
        adjust: ColorAdjust::default(),
        finish: Finish::default(),
        titles: Vec::new(),
        sounds: vec![],
        graphics: Vec::new(),
    }
}

pub(crate) fn media(has_audio: bool) -> Vec<MediaDescriptor> {
    vec![MediaDescriptor {
        id: MediaId(1),
        original_path: "test.mp4".into(),
        proxy_path: Some("proxy.mp4".into()),
        frame_rate: Rational32::new(30, 1),
        time_base: Rational32::new(1, 30),
        frame_count: 300,
        duration: SrcTime::new(300, Rational32::new(1, 30)),
        resolution: Resolution {
            width: 64,
            height: 36,
        },
        has_audio,
        dji_summary: None,
        filmed_on: None,
        srt_path: None,
        role: Default::default(),
    }]
}

struct Anywhere;
impl MediaResolver for Anywhere {
    fn resolve(&self, _: &MediaDescriptor, _: MediaQuality) -> Option<PathBuf> {
        Some("test.mp4".into())
    }
}

fn silent(graph: &RenderGraph) -> Script {
    build(
        graph,
        &media(false),
        &Anywhere,
        RenderSettings::Export1080p,
        DecodeMode::Software,
        AudioMode::Silent,
        None,
    )
    .unwrap()
}

#[test]
fn a_transition_starts_at_the_cut_and_the_film_keeps_its_length() {
    let g = graph(vec![segment(0, 0), segment(1, 12), segment(2, 0)]);
    let script = filter_script(
        &g,
        &media(true),
        &Anywhere,
        RenderSettings::Export1080p,
        AudioMode::SourceAudio,
    )
    .unwrap();
    // The first clip plays 12 frames on; 13 are read so that rounding can
    // never leave it short.
    assert!(
        script.contains("[0:v:0]trim=end_frame=43,setpts=PTS-STARTPTS,"),
        "{script}"
    );
    assert!(script.contains("tpad=stop_mode=clone:stop=12,trim=end_frame=42[v0]"));
    // Seconds, not frames: the cut is at frame 30 of 30 fps.
    assert!(
        script.contains("[v0][v1]xfade=transition=wipeleft:duration=0.4:offset=1[j1]"),
        "{script}"
    );
    assert!(script.contains("[j1][v2]concat=n=2:v=1:a=0,fps=30/1[outv]"));
    // The sound follows the timeline and is never cut short.
    assert!(script.contains("[a0][a1][a2]concat=n=3:v=0:a=1[outa]"));
    assert!(!script.contains("atrim=end"));
}

#[test]
fn a_transition_never_outlasts_its_clip_and_the_first_clip_has_none() {
    let mut short = segment(1, 90);
    short.frame_count = 10;
    let script = silent(&graph(vec![segment(0, 20), short])).graph;
    assert_eq!(script.matches("xfade").count(), 1);
    assert!(script.contains(&format!("duration={}:offset=1[outv]", 10.0 / 30.0)));
    let one = silent(&graph(vec![segment(0, 20)])).graph;
    assert!(!one.contains("xfade") && !one.contains("tpad"), "{one}");
}

#[test]
fn a_clip_at_the_end_of_its_source_holds_its_last_frame() {
    let mut last = segment(0, 0);
    (last.source_first_frame, last.source_end_frame) = (270, 300);
    let script = silent(&graph(vec![last, segment(1, 12)])).graph;
    assert!(script.contains("[0:v:0]trim=end_frame=30,"), "{script}");
    assert!(script.contains("tpad=stop_mode=clone:stop=12"));
}

#[test]
fn speed_retimes_picture_and_sound() {
    let script = |speed: u32, frames: i64| {
        let mut s = segment(0, 0);
        s.speed_pct = speed;
        s.source_end_frame = s.source_first_frame + frames;
        filter_script(
            &graph(vec![s]),
            &media(true),
            &Anywhere,
            RenderSettings::Export1080p,
            AudioMode::SourceAudio,
        )
        .unwrap()
    };
    let normal = script(100, 30);
    assert!(normal.contains("trim=end_frame=30,setpts=PTS-STARTPTS,"));
    assert!(!normal.contains("atempo"));
    let fast = script(200, 60);
    assert!(fast.contains("trim=end_frame=60,setpts=N*1*100/(30*200*TB),"));
    assert!(fast.contains("atempo=2.00,asetpts=PTS-STARTPTS"));
    let slow = script(25, 8);
    assert!(slow.contains("setpts=N*1*100/(30*25*TB),"));
    assert!(slow.contains(",atempo=0.50,atempo=0.50,"));
}

#[test]
fn a_speed_between_frames_is_mixed_and_a_whole_one_is_not() {
    let script = |speed: u32, ramp: SpeedRamp| {
        let mut s = segment(0, 0);
        (s.speed_pct, s.ramp) = (speed, ramp);
        s.source_end_frame = s.source_first_frame + i64::from(speed) * 3 / 10;
        silent(&graph(vec![s])).graph
    };
    for (speed, ramp) in [
        (150, SpeedRamp::None),
        (250, SpeedRamp::None),
        (50, SpeedRamp::None),
        (200, SpeedRamp::Dip),
        (100, SpeedRamp::Freeze),
    ] {
        let script = script(speed, ramp);
        assert!(script.contains("framerate=fps=60/1:"), "{speed}: {script}");
        assert!(script.contains("tpad=stop_mode=clone"), "{speed}");
    }
    for speed in [100, 200, 300] {
        assert!(!script(speed, SpeedRamp::None).contains("framerate"));
    }
}

#[test]
fn each_mix_of_colours_is_one_table_applied_before_the_cut() {
    let mut warm = segment(1, 0);
    warm.look = CreativeLook::GoldenHour;
    let mut g = graph(vec![segment(0, 0), warm, segment(2, 0)]);
    let plain = silent(&g);
    assert_eq!(plain.files.len(), 1);
    assert!(!plain.graph.contains("lut3d=file=look1"));
    g.look = CreativeLook::Moody;
    let script = silent(&g);
    let names: Vec<_> = script.files.iter().map(|f| f.0.as_str()).collect();
    assert_eq!(names, ["look0.cube", "look1.cube"]);
    assert_eq!(script.graph.matches("lut3d=file=look0.cube").count(), 2);
    assert_eq!(script.graph.matches("lut3d=file=look1.cube").count(), 1);
    g.finish.look_strength = 0;
    assert_eq!(
        silent(&g).files.len(),
        1,
        "only the clip's own look is left"
    );
}

#[test]
fn finishing_runs_once_over_the_whole_film() {
    let mut g = graph(vec![segment(0, 0), segment(1, 10)]);
    g.finish = Finish {
        grain: 25,
        vignette: 40,
        bars: Bars::Cinema,
        fade_in_frames: 12,
        fade_out_frames: 24,
        ..Finish::default()
    };
    g.titles = vec![TimelineTitle {
        clip_id: ClipId(9),
        text: "'; quit [outv]".into(),
        design: TitleDesign::default(),
        sequence_start: SeqTime::ZERO,
        duration: SeqTime(30 * FRAME),
        protected: true,
    }];
    let script = silent(&g);
    assert!(
        script.graph.contains(";\n[film]null[bright];movie=filename=corners.pam,scale=64:36:flags=bicubic,format=yuva420p[corners];[bright][corners]overlay=format=yuv420,noise=c0s=6:c0f=t+u,fade=t=in:s=0:n=12,fade=t=out:s=36:n=24,drawbox=x=0:y=0:w=iw:h=4:"),
        "{}",
        script.graph
    );
    assert!(
        script
            .graph
            .ends_with("ass=filename=titles.ass:fontsdir=fonts[outv]\n")
    );
    // The title's words are only in the subtitle file.
    assert!(!script.graph.contains("quit"));
    assert!(script.needs_fonts && script.files.iter().any(|f| f.0 == "titles.ass"));
}

#[test]
fn effects_need_frames_outside_the_graphics_card() {
    let cuda = |g: &RenderGraph| {
        build(
            g,
            &media(false),
            &Anywhere,
            RenderSettings::Export1080p,
            DecodeMode::Cuda,
            AudioMode::Silent,
            None,
        )
    };
    assert!(cuda(&graph(vec![segment(0, 0), segment(1, 0)])).is_ok());
    let mut moving = segment(0, 0);
    moving.motion = ClipMotion::PushIn;
    let mut graded = graph(vec![segment(0, 0)]);
    graded.look = CreativeLook::Vivid;
    for g in [
        graph(vec![moving]),
        graph(vec![segment(0, 0), segment(1, 8)]),
        graded,
    ] {
        assert!(matches!(
            cuda(&g),
            Err(RenderError::IncompatibleDecodeMode(DecodeMode::Cuda))
        ));
    }
}

#[test]
fn an_effect_in_a_part_of_a_clip_is_blended_with_the_plain_picture() {
    let filters = |range, next: u64| {
        let mut first = segment(0, 0);
        first.effect = ClipEffect::Dream;
        first.effect_range = range;
        let graph = graph(vec![first, segment(1, next)]);
        filter_script(
            &graph,
            &media(false),
            &Anywhere,
            RenderSettings::Export1080p,
            AudioMode::Silent,
        )
        .unwrap()
    };
    let long = segment(0, 0).frame_count;
    let whole = filters(None, 0);
    let inside = filters(Some((6, long - 6)), 0);
    assert_eq!(whole.matches("transition=fade").count(), 0);
    assert_eq!(inside.matches("transition=fade").count(), 2);
    assert!(inside.contains(&format!("trim=start_frame=6:end_frame={}", long - 6)));
    // A part that reaches the end goes on under the next transition.
    let last = filters(Some((6, long)), 5);
    assert!(last.contains(&format!("trim=start_frame=6:end_frame={}", long + 5)));
    assert!(!last.contains("[ec0]"));
}

#[test]
fn music_starts_where_it_is_told_and_fades_with_the_picture() {
    let mut g = graph(vec![segment(0, 0), segment(1, 0), segment(2, 0), {
        let mut long = segment(3, 0);
        long.frame_count = 210;
        long
    }]);
    g.finish.fade_out_frames = 90;
    let music = BackgroundMusicSpec {
        file_path: "song.mp3".into(),
        volume_db: 0.0,
        start: SeqTime(12 * 30 * FRAME),
        beats_ms: Vec::new(),
        ..BackgroundMusicSpec::default()
    };
    let script = filter_script_with_bgm(
        &g,
        &media(false),
        &Anywhere,
        RenderSettings::Preview,
        AudioMode::SourceAudio,
        Some(&music),
    )
    .unwrap();
    assert!(
        script.contains("[4:a:0]atrim=12.000000:22.000000,asetpts=PTS-STARTPTS,apad=whole_dur=10.000000,atrim=0:10.000000,asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.05,afade=t=out:st=7.000000:d=3.000000[bgm]"),
        "{script}"
    );
}

#[test]
fn music_waits_for_the_end_of_the_opening_and_stops_before_the_closing() {
    let [mut opening, mut closing] = [0, 3].map(|i| segment(i, 0));
    (opening.media_id, closing.media_id) = (MediaId(8), MediaId(9));
    let mut g = graph(vec![opening, segment(1, 0), segment(2, 0), closing]);
    g.finish.fade_out_frames = 30;
    g.look = CreativeLook::Vivid;
    let mut videos = media(true);
    for (id, role) in [(8, MediaRole::Intro), (9, MediaRole::Outro)] {
        let ready = MediaDescriptor {
            id: MediaId(id),
            role,
            ..videos[0].clone()
        };
        videos.push(ready);
    }
    assert_eq!(music_frames(&g, &videos), 30..90);
    let music = BackgroundMusicSpec {
        file_path: "song.mp3".into(),
        volume_db: 0.0,
        start: SeqTime::ZERO,
        beats_ms: Vec::new(),
        ..BackgroundMusicSpec::default()
    };
    let script = filter_script_with_bgm(
        &g,
        &videos,
        &Anywhere,
        RenderSettings::Preview,
        AudioMode::SourceAudio,
        Some(&music),
    )
    .unwrap();
    assert!(
        script.contains("[4:a:0]atrim=0:2.000000,asetpts=PTS-STARTPTS,apad=whole_dur=2.000000,atrim=0:2.000000,asetpts=PTS-STARTPTS,afade=t=out:st=1.000000:d=1.000000,adelay=1000:all=1,apad=whole_dur=4.000000,atrim=0:4.000000[bgm]"),
        "{script}"
    );
    // Only the ready-made parts are heard in a preview, and they keep their colours.
    let line = |i: usize, kind: char| {
        let end = format!("[{kind}{i}]");
        script
            .lines()
            .find(|l| l.trim_end_matches(';').ends_with(&end))
            .unwrap()
            .to_owned()
    };
    for (i, ready) in [(0, true), (1, false), (2, false), (3, true)] {
        assert_eq!(line(i, 'a').contains("anullsrc"), !ready, "{script}");
        assert_eq!(line(i, 'v').contains("lut3d"), !ready, "{script}");
    }
}

#[test]
fn an_upright_film_is_cut_out_around_the_subject() {
    use crate::{Codec, DescriptorResolver, Fit, Output, Quality};
    let mut film = graph(vec![segment(0, 0)]);
    film.resolution = OutputResolution {
        width: 1080,
        height: 1920,
    };
    film.segments[0].focus = 720;
    film.finish.bars = Bars::Cinema;
    let output = Output {
        codec: Codec::H265,
        quality: Quality::Balanced,
        frame_rate: Some(Rational32::new(60, 1)),
        audio_kbps: 320,
        fit: Fit::Fill,
    };
    let made = |output| {
        filter_script(
            &film,
            &media(false),
            &DescriptorResolver,
            RenderSettings::Custom(output),
            AudioMode::Silent,
        )
        .unwrap()
    };
    let text = made(output);
    assert!(text.contains("force_original_aspect_ratio=increase,crop=1080:1920:"));
    assert!(text.contains("iw*720/1000-ow/2") && !text.contains("pad="));
    assert!(text.contains("format=yuv420p10le"));
    // Bars would take most of an upright picture.
    assert!(!text.contains("drawbox"));
    assert!(text.trim_end().ends_with("fps=60/1[outv]"));
    let bars = made(Output {
        fit: Fit::Bars,
        codec: Codec::H264,
        frame_rate: None,
        ..output
    });
    assert!(bars.contains("pad=1080:1920") && bars.contains("format=yuv420p"));
    assert!(!bars.contains("10le") && !bars.contains("crop="));
}

#[test]
fn an_opening_is_heard_under_the_first_shot_that_appears_in_it() {
    let mut first = segment(1, 12);
    first.transition_kind = TransitionKind::Lens;
    let mut opening = segment(0, 0);
    opening.media_id = MediaId(2);
    let g = graph(vec![opening, first, segment(2, 6)]);
    let mut all = media(true);
    all.push(MediaDescriptor {
        id: MediaId(2),
        role: MediaRole::Intro,
        ..all[0].clone()
    });
    let script = filter_script(
        &g,
        &all,
        &Anywhere,
        RenderSettings::Export1080p,
        AudioMode::SourceAudio,
    )
    .unwrap();
    // From its out point, frame 130 of 30 a second, at the cut after a second.
    assert!(script.contains("[0:a:0]atrim=start=4.3333:duration=0.4000,"));
    assert!(script.contains("adelay=1000:all=1[at0]"));
    assert!(script.contains("[outa][at0]amix=inputs=2:duration=first:normalize=0[outa]"));
    // Footage ends at its cut.
    assert!(!script.contains("[at1]"));
}

#[test]
fn the_hole_of_the_lens_opens_as_far_as_the_picture_reaches() {
    let g = graph(vec![segment(0, 0), {
        let mut s = segment(1, 20);
        s.transition_kind = TransitionKind::Lens;
        s
    }]);
    let text = silent(&g).graph;
    assert!(text.contains("0.05*pow(15,"), "{text}");
    // The flight of the openings lasts 42 frames; 20 are its last part.
    assert!(text.contains("((N+22)/42)"), "{text}");
    assert!(!text.contains("*P"), "{text}");
    assert!(text.contains("maskedmerge"));
    // Its corners are 0.574 of the width away from the middle.
    let hole = |p: f64| 0.05 * 15_f64.powf(p + 0.8 * p * p - 0.8 * p * p * p);
    assert!(hole(0.0) < 0.06 && hole(1.0) * 0.9 > 0.574);
    assert!((1..=20).all(|k| hole(f64::from(k) / 20.0) > hole(f64::from(k - 1) / 20.0)));
}

#[test]
fn a_closing_lens_is_the_opening_one_backwards() {
    let g = graph(vec![segment(0, 0), {
        let mut s = segment(1, 20);
        s.transition_kind = TransitionKind::LensClose;
        s
    }]);
    let text = silent(&g).graph;
    // It begins with the whole flight and ends before the hole is smallest.
    assert!(text.contains("((42-N)/42)"), "{text}");
    assert!(text.contains("((20-N)/20)"), "{text}");
    assert!(!text.contains("*P"), "{text}");
    // The clip before is the one in the hole.
    assert!(
        text.contains("[ja1]fps=") && text.contains("[jb1]setparams="),
        "{text}"
    );
}
