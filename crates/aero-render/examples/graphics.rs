//! Renders every moving graphic over a video, to look at them and to time them.
//!
//! `graphics <video.mp4> <folder> [height] [first frame] [part of a name]`
//!
//! The video has to run at 30000/1001 pictures a second.

use aero_api::{MediaDescriptor, Resolution};
use aero_core::{
    graphic::{Graphic, GraphicKind, GraphicPlace, Spot},
    ids::{ClipId, MediaId},
    source::ExactTime,
    style::{ClipEffect, ClipMotion, SpeedRamp, TitleColor, TitleStyle},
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
const FRAMES: i64 = 105;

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

/// Texts and places that show what a kind is for.
fn sample(kind: GraphicKind) -> Graphic {
    let at = |places: &[(i32, i32)]| places.iter().map(|&(x, y)| Spot { x, y }).collect();
    let (text, subtitle, spots, color, style) = match kind {
        GraphicKind::Label => (
            "Náš dom",
            "postavený 1968",
            at(&[(4200, 5200)]),
            TitleColor::Gold,
            TitleStyle::Caption,
        ),
        GraphicKind::Pin => (
            "Podhradie",
            "",
            at(&[(5000, 6000)]),
            TitleColor::Red,
            TitleStyle::Caption,
        ),
        GraphicKind::Beacon => (
            "Tu sme štartovali",
            "",
            at(&[(5000, 4500)]),
            TitleColor::Sky,
            TitleStyle::Caption,
        ),
        GraphicKind::Bubble => (
            "Ahoj, tu som!",
            "",
            at(&[(4500, 6200)]),
            TitleColor::White,
            TitleStyle::Caption,
        ),
        GraphicKind::Arrow => (
            "Kostol",
            "z roku 1788",
            at(&[(5600, 5800)]),
            TitleColor::Gold,
            TitleStyle::Caption,
        ),
        GraphicKind::Circle => (
            "Pozri sem",
            "",
            at(&[(5000, 4500)]),
            TitleColor::Red,
            TitleStyle::Caption,
        ),
        GraphicKind::Target => (
            "Cieľ",
            "120 m od nás",
            at(&[(5000, 4500)]),
            TitleColor::Mint,
            TitleStyle::Bold,
        ),
        GraphicKind::Box => (
            "Nová strecha",
            "",
            at(&[(3200, 3000), (6400, 6800)]),
            TitleColor::Gold,
            TitleStyle::Caption,
        ),
        GraphicKind::Spotlight => (
            "Záhrada",
            "",
            at(&[(5000, 4500)]),
            TitleColor::White,
            TitleStyle::Elegant,
        ),
        GraphicKind::Route => (
            "Vyhliadka",
            "2 km",
            at(&[
                (1500, 8000),
                (3500, 6000),
                (4500, 6500),
                (6500, 4000),
                (8000, 3500),
            ]),
            TitleColor::Coral,
            TitleStyle::Caption,
        ),
        GraphicKind::Area => (
            "Pozemok",
            "850 m²",
            at(&[(3000, 3000), (6500, 2500), (7500, 6500), (3500, 7500)]),
            TitleColor::Sky,
            TitleStyle::Caption,
        ),
        GraphicKind::Distance => (
            "350 m",
            "od cesty",
            at(&[(2500, 6000), (7500, 5200)]),
            TitleColor::White,
            TitleStyle::Caption,
        ),
        GraphicKind::Height => (
            "120 m",
            "nad zemou",
            at(&[(4500, 8500), (4500, 2000)]),
            TitleColor::Gold,
            TitleStyle::Bold,
        ),
        GraphicKind::Bar => (
            "Plavecký Peter",
            "Malé Karpaty",
            at(&[]),
            TitleColor::Gold,
            TitleStyle::Caption,
        ),
        GraphicKind::Counter => (
            "1 250 m",
            "nad morom",
            at(&[]),
            TitleColor::White,
            TitleStyle::Bold,
        ),
        GraphicKind::Viewfinder => (
            "DJI Mini 3",
            "4K 30",
            at(&[]),
            TitleColor::White,
            TitleStyle::Caption,
        ),
        GraphicKind::Frame => (
            "Leto 2026",
            "",
            at(&[]),
            TitleColor::White,
            TitleStyle::Cinematic,
        ),
        GraphicKind::Confetti => ("Hurá!", "", at(&[]), TitleColor::White, TitleStyle::Bold),
        GraphicKind::Progress => ("", "", at(&[]), TitleColor::Gold, TitleStyle::Caption),
    };
    Graphic {
        kind,
        text: text.into(),
        subtitle: subtitle.into(),
        style,
        color,
        reach: 900,
        spots,
        place: GraphicPlace::Film {
            at_ms: 0,
            length_ms: 3500,
        },
        ..Graphic::default()
    }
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
    for kind in GraphicKind::ALL {
        if !kind.name().contains(&part) {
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
            titles: Vec::new(),
            sounds: Vec::new(),
            graphics: vec![sample(kind)],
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
            &folder.join(format!("{}.mp4", kind.name())),
            true,
            &CancellationToken::default(),
            AudioMode::Silent,
            None,
            |_| {},
        );
        match result {
            Ok(_) => println!("{}: {} ms", kind.name(), started.elapsed().as_millis()),
            Err(error) => println!("{}: {error}", kind.name()),
        }
    }
}
