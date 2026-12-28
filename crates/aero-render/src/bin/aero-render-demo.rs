use aero_api::{EditRequest, MediaDescriptor, ProjectSession, Resolution};
use aero_core::{
    history::Rev,
    ids::{ClipId, MediaId, ProjectId},
    source::ExactTime,
    time::{FrameRate, Rational32, SrcTime},
};
use aero_media::runner::SystemRunner;
use aero_render::{
    AudioMode, CancellationToken, DescriptorResolver, OutputResolution, RenderGraph,
    RenderSettings, export, render_preview,
};
use std::{
    env,
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
};
static ID: AtomicU64 = AtomicU64::new(1);
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut a = env::args().skip(1).peekable();
    let preset=a.next().ok_or("usage: aero-render-demo <preview|1080p|4k30> <out.mp4> <file> <in_frame> <out_frame> [--proxy=<proxy>] [...]")?;
    let out = PathBuf::from(a.next().ok_or("missing output")?);
    let settings = match preset.as_str() {
        "preview" => RenderSettings::Preview,
        "1080p" => RenderSettings::Export1080p,
        "4k30" => RenderSettings::Export4K30,
        _ => return Err("unknown preset".into()),
    };
    let mut cuts = Vec::new();
    while let Some(file) = a.next() {
        let i: i64 = a.next().ok_or("missing in_frame")?.parse()?;
        let o: i64 = a.next().ok_or("missing out_frame")?.parse()?;
        if i < 0 || o <= i {
            return Err("invalid frame range".into());
        }
        let proxy = a
            .peek()
            .and_then(|next| next.strip_prefix("--proxy="))
            .map(PathBuf::from);
        if proxy.is_some() {
            a.next();
        }
        cuts.push((PathBuf::from(file), i, o, proxy));
    }
    if cuts.is_empty() {
        return Err("no cuts".into());
    }
    let resolution = if settings == RenderSettings::Export4K30 {
        OutputResolution {
            width: 3840,
            height: 2160,
        }
    } else if settings == RenderSettings::Export1080p {
        OutputResolution {
            width: 1920,
            height: 1080,
        }
    } else {
        OutputResolution {
            width: 960,
            height: 540,
        }
    };
    let rate = FrameRate::Fps29_97;
    let mut session = ProjectSession::new(
        ProjectId(1),
        rate,
        Resolution {
            width: resolution.width,
            height: resolution.height,
        },
    );
    let mut req = Vec::new();
    let mut descriptors = Vec::new();
    for (path, start, end, proxy_path) in cuts {
        let id = MediaId(ID.fetch_add(1, Ordering::Relaxed));
        let (n, d) = rate.fps();
        let duration = SrcTime::new(3_000_000_000, Rational32::new(1, 30_000));
        let desc = MediaDescriptor {
            id,
            original_path: path,
            proxy_path,
            frame_rate: Rational32::new(n as i32, d as i32),
            time_base: Rational32::new(1, 30_000),
            frame_count: 90_000,
            duration,
            resolution: Resolution {
                width: 3840,
                height: 2160,
            },
            has_audio: false,
            dji_summary: None,
            filmed_on: None,
            srt_path: None,
            role: Default::default(),
        };
        session.register_media(desc.clone())?;
        descriptors.push(desc);
        req.push(EditRequest::Append {
            clip_id: ClipId(id.0),
            media_id: id,
            source_in: ExactTime::new(i128::from(start) * 1001, 30_000)?,
            source_out: ExactTime::new(i128::from(end) * 1001, 30_000)?,
        });
    }
    session.apply_batch(Rev(0), req)?;
    let graph = RenderGraph::from_session(&session, rate, resolution)?;
    let token = CancellationToken::default();
    if settings == RenderSettings::Preview {
        let job = render_preview(
            &SystemRunner,
            &graph,
            &descriptors,
            &DescriptorResolver,
            "ffmpeg",
            &out,
            1,
            &token,
            |p| {
                eprintln!(
                    "{} / {} frames ({:?})",
                    p.frames_done, p.total_frames, p.encoder
                )
            },
        )?;
        eprintln!(
            "encoder={} decode={} elapsed={:.3}s frames={} preview={}",
            job.encoder.name(),
            job.decode_mode.name(),
            job.wall_time.as_secs_f64(),
            graph.total_frames,
            job.path.display()
        );
    } else {
        let (enc, decode_mode, elapsed) = export(
            &SystemRunner,
            &graph,
            &descriptors,
            &DescriptorResolver,
            settings,
            "ffmpeg",
            &out,
            false,
            &token,
            AudioMode::Silent,
            |p: aero_render::RenderProgress| {
                eprintln!(
                    "{} / {} frames ({:?})",
                    p.frames_done, p.total_frames, p.encoder
                )
            },
        )?;
        eprintln!(
            "encoder={} decode={} elapsed={:.3}s frames={}",
            enc.name(),
            decode_mode.name(),
            elapsed.as_secs_f64(),
            graph.total_frames
        );
    }
    Ok(())
}
