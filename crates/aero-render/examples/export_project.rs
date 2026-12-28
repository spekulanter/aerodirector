//! Diagnostic: export a saved project.json with the real renderer and print the
//! full error. Usage: export_project <project.json> <out.mp4> <720p|1080p|4k>
use std::path::{Path, PathBuf};

use aero_api::{MediaDescriptor, ProjectSession};
use aero_media::runner::SystemRunner;
use aero_render::{
    AudioMode, CancellationToken, MediaQuality, MediaResolver, OutputResolution, RenderGraph,
    RenderSettings, export_with_bgm,
};

struct Resolver;
impl MediaResolver for Resolver {
    fn resolve(&self, m: &MediaDescriptor, _: MediaQuality) -> Option<PathBuf> {
        Some(m.original_path.clone())
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let session = ProjectSession::open(&args[1]).expect("open project");
    let (rate, _) = session.sequence_settings();
    let (settings, w, h) = match args[3].as_str() {
        "720p" => (RenderSettings::Export720p, 1280, 720),
        "1080p" => (RenderSettings::Export1080p, 1920, 1080),
        _ => (RenderSettings::Export4K30, 3840, 2160),
    };
    let graph = RenderGraph::from_session(
        &session,
        rate,
        OutputResolution {
            width: w,
            height: h,
        },
    )
    .map_err(|e| eprintln!("graph error: {e:?}"))
    .expect("graph");
    let bgm = session
        .background_music()
        .map(|b| aero_render::BackgroundMusicSpec {
            file_path: b.file_path.clone(),
            volume_db: b.volume_db,
            start: b.start,
            beats_ms: Vec::new(),
        });
    let result = export_with_bgm(
        &SystemRunner,
        &graph,
        session.media_list(),
        &Resolver,
        settings,
        "ffmpeg",
        Path::new(&args[2]),
        true,
        &CancellationToken::default(),
        AudioMode::SourceAudio,
        bgm.as_ref(),
        |p| {
            if p.frames_done % 300 == 0 {
                eprintln!("{}/{}", p.frames_done, p.total_frames)
            }
        },
    );
    let text = format!("{result:?}");
    let tail: String = text
        .chars()
        .rev()
        .take(1500)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    println!("{tail}");
}
