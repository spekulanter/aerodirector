//! Renders every transition, move, effect and speed ramp from two videos, to
//! look at them and to time them.
//!
//! `effects <before.mp4> <now.mp4> <folder> [height] [part of a name]`
//!
//! Both videos have to run at 30000/1001 pictures a second. The first shows
//! its frames from 60 on, the second likewise.

use aero_api::{MediaDescriptor, Resolution};
use aero_core::{
    ids::{ClipId, MediaId},
    model::TransitionKind,
    source::ExactTime,
    style::{ClipEffect, ClipMotion, SpeedRamp},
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

struct Resolver;
impl MediaResolver for Resolver {
    fn resolve(&self, m: &MediaDescriptor, _: MediaQuality) -> Option<PathBuf> {
        Some(m.original_path.clone())
    }
}

fn segment(media: u64, at: i64, frames: i64) -> RenderSegment {
    let exact = |frame: i64| ExactTime::new(i128::from(frame) * 1_001, 30_000).unwrap();
    RenderSegment {
        clip_id: ClipId(1),
        media_id: MediaId(media),
        source_in: exact(60),
        source_out: exact(60 + frames),
        seq_start: SeqTime(at * FrameRate::Fps29_97.frame_flicks()),
        duration: SeqTime(frames * FrameRate::Fps29_97.frame_flicks()),
        source_first_frame: 60,
        source_end_frame: 60 + frames,
        source_spare: ExactTime::ZERO,
        sequence_first_frame: at,
        frame_count: frames.unsigned_abs(),
        speed_pct: 100,
        muted: false,
        audio_gain_db: 0.0,
        audio_fade_in: SeqTime::ZERO,
        audio_fade_out: SeqTime::ZERO,
        transition_in_frames: 0,
        transition_kind: TransitionKind::Fade,
        look: Default::default(),
        ramp: SpeedRamp::None,
        motion: ClipMotion::None,
        effect: ClipEffect::None,
        effect_range: None,
        adjust: Default::default(),
        focus: MIDDLE,
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let media: Vec<MediaDescriptor> = [(1, &args[1]), (2, &args[2])]
        .into_iter()
        .map(|(id, path)| {
            let base = Rational32::new(1, 30_000);
            MediaDescriptor {
                id: MediaId(id),
                original_path: path.into(),
                proxy_path: None,
                frame_rate: RATE,
                time_base: base,
                frame_count: 300,
                duration: SrcTime::new(300 * 1_001, base),
                resolution: Resolution {
                    width: 1280,
                    height: 720,
                },
                has_audio: false,
                dji_summary: None,
                filmed_on: None,
                srt_path: None,
                role: Default::default(),
            }
        })
        .collect();
    let folder = Path::new(&args[3]);
    let height: u32 = args.get(4).map_or(720, |h| h.parse().unwrap());
    let part = args.get(5).cloned().unwrap_or_default();
    let render = |name: String, change: &dyn Fn(&mut RenderSegment)| {
        if !name.contains(&part) {
            return;
        }
        let mut now = segment(2, 15, 45);
        change(&mut now);
        let graph = RenderGraph {
            frame_rate: RATE,
            resolution: OutputResolution {
                width: height / 9 * 16,
                height,
            },
            segments: vec![segment(1, 0, 15), now],
            total_frames: 60,
            look: Default::default(),
            adjust: Default::default(),
            finish: Default::default(),
            titles: Vec::new(),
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
            AudioMode::Silent,
            None,
            |_| {},
        );
        match result {
            Ok((encoder, decoder, ..)) => println!(
                "{name}: {} ms, {encoder:?}, {decoder:?}",
                started.elapsed().as_millis()
            ),
            Err(error) => println!("{name}: {error}"),
        }
    };
    for kind in TransitionKind::ALL {
        render(format!("cut-{kind:?}"), &|s| {
            // The lens is made for the end of the ready-made openings, 1.4 s.
            let lens = matches!(kind, TransitionKind::Lens | TransitionKind::LensClose);
            let most = if lens { 42 } else { 15 };
            s.transition_in_frames = (kind.longest_ms() * 30 / 1000).min(most);
            s.transition_kind = kind;
        });
    }
    for motion in ClipMotion::ALL {
        render(format!("move-{motion:?}"), &|s| s.motion = motion);
    }
    for effect in ClipEffect::ALL {
        render(format!("effect-{effect:?}"), &|s| s.effect = effect);
    }
    // The same in the middle of the clip only.
    for effect in ClipEffect::ALL.into_iter().filter(|e| e.has_range()) {
        for (name, range) in [("inside", (12, 36)), ("start", (0, 24)), ("end", (20, 45))] {
            render(format!("part-{effect:?}-{name}"), &|s| {
                s.effect = effect;
                s.effect_range = Some(range);
            });
        }
    }
    for ramp in SpeedRamp::ALL {
        render(format!("ramp-{ramp:?}"), &|s| s.ramp = ramp);
    }
}
