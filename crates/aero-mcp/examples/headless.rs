//! Developer tool: the AI tools over a project without the app, on stdin and
//! stdout. For trying real AI clients.
//!
//! headless <folder> <music folder or -> <video> ...
//! headless <folder> <music folder or -> --screen
//!
//! The second form prints what the app's screen would get, for its demo mode.
//!
//! Makes `<folder>/film.aero.json` from the videos (or opens it), saves every
//! change there and writes exports next to it. `<folder>/log.jsonl` keeps what
//! the client called.

use aero_api::{MediaDescriptor, ProjectSession, Resolution};
use aero_core::{
    ids::{MediaId, ProjectId},
    time::FrameRate,
};
use aero_mcp::{Activity, ExportOrder, ExportSize, Host, HostResult, serve_stdio};
use aero_media::{import::probe_facts, runner::SystemRunner};
use aero_render::{
    AudioMode, BackgroundMusicSpec, CancellationToken, DescriptorResolver, OutputResolution,
    RenderGraph, RenderSettings, export_with_bgm,
};
use aero_studio::{FilmBase, Places, Studio};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

struct Headless {
    folder: PathBuf,
    session: Mutex<ProjectSession>,
    studio: Arc<Studio>,
    jobs: Arc<Mutex<BTreeMap<u32, Value>>>,
    start: Instant,
}

impl Host for Headless {
    fn run(&self, op: &mut dyn FnMut(&mut ProjectSession) -> HostResult) -> HostResult {
        let mut session = self.session.lock().map_err(|_| "the project is busy")?;
        let outcome = op(&mut session)?;
        if outcome.changed {
            session
                .save(self.folder.join("film.aero.json"))
                .map_err(|e| e.to_string())?;
        }
        Ok(outcome)
    }
    fn studio(&self) -> Result<Arc<Studio>, String> {
        Ok(self.studio.clone())
    }
    fn export(&self, order: ExportOrder) -> Result<Value, String> {
        let session = self.session.lock().map_err(|_| "busy")?.clone();
        let (width, height, settings) = match order.size {
            ExportSize::P720 => (1280, 720, RenderSettings::Export720p),
            ExportSize::P1080 | ExportSize::P1440 => (1920, 1080, RenderSettings::Export1080p),
            ExportSize::K4 => (3840, 2160, RenderSettings::Export4K30),
        };
        let graph = RenderGraph::from_session(
            &session,
            session.sequence_settings().0,
            OutputResolution { width, height },
        )
        .map_err(|e| e.to_string())?;
        let mut jobs = self.jobs.lock().map_err(|_| "busy")?;
        let job = u32::try_from(jobs.len()).unwrap_or(0) + 1;
        jobs.insert(job, json!({ "job": job, "state": "running" }));
        let all = self.jobs.clone();
        let out = self.folder.join(format!("film-{job}.mp4"));
        let studio = self.studio.clone();
        std::thread::spawn(move || {
            let mut music = session.background_music().map(BackgroundMusicSpec::from);
            if let Some(music) = &mut music {
                music.beats_ms = studio.beats_for(music, &graph);
            }
            let result = export_with_bgm(
                &SystemRunner,
                &graph,
                session.media_list(),
                &DescriptorResolver,
                settings,
                "ffmpeg",
                &out,
                true,
                &CancellationToken::default(),
                AudioMode::SourceAudio,
                music.as_ref(),
                |_| {},
            );
            let state = match result {
                Ok(_) => {
                    let name = out.file_name().map(|n| n.to_string_lossy());
                    json!({ "job": job, "state": "done", "file": name })
                }
                Err(e) => json!({ "job": job, "state": "failed", "error": e.to_string() }),
            };
            if let Ok(mut jobs) = all.lock() {
                jobs.insert(job, state);
            }
        });
        Ok(json!({ "job": job }))
    }
    fn job_status(&self, job: u32) -> Result<Value, String> {
        self.jobs
            .lock()
            .map_err(|_| "busy")?
            .get(&job)
            .cloned()
            .ok_or_else(|| "there is no such job".into())
    }
    fn cancel_job(&self, _: u32) -> Result<Value, String> {
        Err("not in this developer tool".into())
    }
    fn activity(&self, activity: Activity) {
        if !activity.done {
            return;
        }
        let ms = u64::try_from(self.start.elapsed().as_millis()).unwrap_or(0);
        let line = json!({ "ms": ms, "call": activity });
        if let Ok(mut log) = std::fs::File::options()
            .create(true)
            .append(true)
            .open(self.folder.join("log.jsonl"))
        {
            let _ = writeln!(log, "{line}");
        }
    }
}

fn open(folder: &Path, videos: &[String]) -> Result<ProjectSession, String> {
    let file = folder.join("film.aero.json");
    if file.is_file() {
        return ProjectSession::open(&file).map_err(|e| e.to_string());
    }
    let mut session = ProjectSession::new(
        ProjectId(1),
        FrameRate::Fps29_97,
        Resolution {
            width: 1920,
            height: 1080,
        },
    );
    for (n, video) in videos.iter().enumerate() {
        let path = std::path::absolute(video).map_err(|e| e.to_string())?;
        let facts = probe_facts(&path).map_err(|_| format!("video {} is not readable", n + 1))?;
        session
            .register_media(MediaDescriptor {
                id: MediaId(n as u64 + 1),
                original_path: path,
                proxy_path: None,
                frame_rate: facts.frame_rate,
                time_base: facts.time_base,
                frame_count: facts.frame_count,
                duration: facts.duration,
                resolution: Resolution {
                    width: facts.width,
                    height: facts.height,
                },
                has_audio: facts.has_audio,
                dji_summary: None,
                filmed_on: None,
                srt_path: None,
                role: Default::default(),
            })
            .map_err(|e| e.to_string())?;
    }
    Ok(session)
}

#[tokio::main]
async fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [folder, music, videos @ ..] = args.as_slice() else {
        return Err("headless <folder> <music folder or -> <video> ...".into());
    };
    let folder = std::path::absolute(folder).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let host = Headless {
        session: Mutex::new(open(&folder, videos)?),
        studio: Arc::new(Studio::new(Places {
            ffmpeg: "ffmpeg".into(),
            cache: folder.join("cache"),
            music: match music.as_str() {
                "-" => folder.join("music"),
                music => music.into(),
            },
            sounds: folder.join("sounds"),
            templates: folder.join("templates"),
            titles: folder.join("titles.json"),
            taste: folder.join("taste"),
            intros: folder.join("intros"),
            ready: Path::new(env!("CARGO_MANIFEST_DIR")).join("../aero-studio/intros"),
        })),
        jobs: Arc::default(),
        start: Instant::now(),
        folder,
    };
    if videos.first().is_some_and(|v| v == "--screen") {
        return screen(&host);
    }
    serve_stdio(Arc::new(host)).await
}

fn screen(host: &Headless) -> Result<(), String> {
    let session = host.session.lock().map_err(|_| "busy")?;
    let base = FilmBase::of(&session).map_err(|e| e.to_string())?;
    let footage = host.studio.footage(&base.media, Duration::from_secs(600));
    let value = json!({
        "timeline": session.timeline_view().map_err(|e| e.to_string())?,
        "media": session.media_list(),
        "sequence": session.sequence_settings(),
        "music": session.background_music(),
        "footage": host.studio.footage_cards(&base, &footage, &[], Duration::from_secs(600)),
        "tracks": host.studio.track_cards(None),
        "templates": host.studio.template_cards(),
    });
    println!("{value}");
    Ok(())
}
