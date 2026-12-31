//! Renders every decorated title over a video, and a typed one in every style
//! with its keys, to look at them, to hear them and to time them.
//!
//! `titles <video.mp4> <folder> [height] [first frame] [part of a name]`
//!
//! The video has to run at 30000/1001 pictures a second.

use aero_api::{MediaDescriptor, Resolution, TimelineTitle};
use aero_core::{
    ids::{ClipId, MediaId},
    source::ExactTime,
    style::{
        ClipEffect, ClipMotion, SpeedRamp, TitleAnimation, TitleDecor, TitleDesign, TitleRow,
        TitleStyle,
    },
    time::{FrameRate, Rational32, SeqTime, SrcTime},
};
use aero_media::runner::SystemRunner;
use aero_render::{
    AudioMode, CancellationToken, MIDDLE, MediaQuality, MediaResolver, OutputResolution,
    RenderGraph, RenderSegment, RenderSettings, export_with_bgm,
};
use std::{
    path::{Path, PathBuf},
    time::Instant,
};

const RATE: Rational32 = Rational32::new(30_000, 1_001);
const FRAMES: i64 = 150;

struct Resolver;
impl MediaResolver for Resolver {
    fn resolve(&self, m: &MediaDescriptor, _: MediaQuality) -> Option<PathBuf> {
        Some(m.original_path.clone())
    }
}

fn segment(start: i64) -> RenderSegment {
    let exact = |frame: i64| ExactTime::new(i128::from(frame) * 1_001, 30_000).unwrap();
    RenderSegment {
        clip_id: ClipId(1),
        media_id: MediaId(1),
        source_in: exact(start),
        source_out: exact(start + FRAMES),
        seq_start: SeqTime::ZERO,
        duration: SeqTime(FRAMES * FrameRate::Fps29_97.frame_flicks()),
        source_first_frame: start,
        source_end_frame: start + FRAMES,
        source_spare: ExactTime::ZERO,
        sequence_first_frame: 0,
        frame_count: FRAMES.unsigned_abs(),
        speed_pct: 100,
        muted: false,
        audio_gain_db: 0.0,
        audio_fade_in: SeqTime::ZERO,
        audio_fade_out: SeqTime::ZERO,
        transition_in_frames: 0,
        transition_kind: aero_core::model::TransitionKind::Fade,
        look: Default::default(),
        ramp: SpeedRamp::None,
        motion: ClipMotion::None,
        effect: ClipEffect::None,
        effect_range: None,
        adjust: Default::default(),
        focus: MIDDLE,
    }
}

/// Text, second line, note and rows for each of them.
fn sample(decor: TitleDecor) -> TimelineTitle {
    let (text, subtitle, note) = match decor {
        TitleDecor::None => ("Pod kopcami", "", ""),
        TitleDecor::Lines => ("Pod kopcami", "", "5. jún 2020"),
        TitleDecor::Frame => ("Lesy nad dedinou", "Slovensko", "jún 2020"),
        TitleDecor::Ridge => ("Víkend v horách", "Malé Karpaty", ""),
        TitleDecor::Stamp => ("Leto na dedine", "Z výšky 120 m", "jún 2020"),
        TitleDecor::Calendar => (
            "Dedina zhora",
            "rodinný výlet, prvý let sezóny",
            "5. jún 2020",
        ),
        TitleDecor::Diary => ("Doma na záhrade", "", ""),
        TitleDecor::Tag => ("Chata pri lese", "hotová za jedno leto", ""),
        TitleDecor::Credits => ("Ďakujem za pozretie", "", ""),
    };
    let rows = [
        ("Natočené", "5. a 6. júna 2020"),
        ("Miesto", "Malé Karpaty"),
        ("Dron", "Fimi X8 SE"),
        ("Hudba", "Teplý večer"),
    ]
    .map(|(name, value)| TitleRow {
        name: name.into(),
        value: value.into(),
    });
    let (style, font) = decor.face();
    TimelineTitle {
        clip_id: ClipId(2),
        text: text.into(),
        design: TitleDesign {
            subtitle: subtitle.into(),
            style,
            font: font.into(),
            color: decor.color(),
            decor,
            note: note.into(),
            rows: if decor == TitleDecor::Credits {
                rows.into()
            } else {
                Vec::new()
            },
            ..TitleDesign::default()
        },
        sequence_start: SeqTime::ZERO,
        duration: SeqTime(FRAMES * FrameRate::Fps29_97.frame_flicks()),
        protected: false,
    }
}

/// The same words typed in a style.
fn typed(style: TitleStyle) -> TimelineTitle {
    let mut title = sample(TitleDecor::None);
    title.text = "Pod kopcami, 5. jún 2020".into();
    title.design = TitleDesign {
        style,
        animation: TitleAnimation::Typing,
        keys: true,
        ..TitleDesign::default()
    };
    title
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let base = Rational32::new(1, 30_000);
    let media = [MediaDescriptor {
        id: MediaId(1),
        original_path: args[1].clone().into(),
        proxy_path: None,
        frame_rate: RATE,
        time_base: base,
        frame_count: 100_000,
        duration: SrcTime::new(100_000 * 1_001, base),
        resolution: Resolution {
            width: 1280,
            height: 720,
        },
        has_audio: false,
        dji_summary: None,
        filmed_on: None,
        srt_path: None,
        role: Default::default(),
    }];
    let folder = Path::new(&args[2]);
    let height: u32 = args.get(3).map_or(1080, |h| h.parse().unwrap());
    let start: i64 = args.get(4).map_or(60, |s| s.parse().unwrap());
    let part = args.get(5).cloned().unwrap_or_default();
    let styles = [
        ("typed-cinematic", TitleStyle::Cinematic),
        ("typed-elegant", TitleStyle::Elegant),
        ("typed-bold", TitleStyle::Bold),
        ("typed-caption", TitleStyle::Caption),
    ];
    let decorated = TitleDecor::ALL.map(|kind| (kind.name(), sample(kind)));
    let all = decorated
        .into_iter()
        .chain(styles.map(|(name, style)| (name, typed(style))));
    for (name, title) in all {
        if !name.contains(&part) {
            continue;
        }
        let graph = RenderGraph {
            frame_rate: RATE,
            resolution: OutputResolution {
                width: height / 9 * 16,
                height,
            },
            segments: vec![segment(start)],
            total_frames: FRAMES.unsigned_abs(),
            look: Default::default(),
            adjust: Default::default(),
            finish: Default::default(),
            titles: vec![title],
            sounds: Vec::new(),
            graphics: Vec::new(),
        };
        let started = Instant::now();
        let settings = match height {
            2160 => RenderSettings::Export4K30,
            1080 => RenderSettings::Export1080p,
            _ => RenderSettings::Export720p,
        };
        let result = export_with_bgm(
            &SystemRunner,
            &graph,
            &media,
            &Resolver,
            settings,
            "ffmpeg",
            &folder.join(format!("{name}.mp4")),
            true,
            &CancellationToken::default(),
            AudioMode::SourceAudio,
            None,
            |_| {},
        );
        match result {
            Ok(_) => println!("{name}: {} ms", started.elapsed().as_millis()),
            Err(error) => println!("{name}: {error}"),
        }
    }
}
