//! A project with real (generated) footage and an MCP client for it.
#![allow(dead_code, reason = "each test file uses a part of this")]

use aero_api::{MediaDescriptor, ProjectSession, Resolution};
use aero_core::{
    ids::{MediaId, ProjectId},
    time::{FrameRate, Rational32, SrcTime},
};
use aero_mcp::{
    Activity, ExportOrder, Host, HostResult, Ideas, MusicOrder, ServeConfig, serve_http,
};
use aero_studio::{Left, Places, Studio};
use rmcp::{
    RoleClient, ServiceExt,
    model::{CallToolRequestParams, ClientConfig},
    service::RunningService,
    transport::{
        StreamableHttpClientTransport, streamable_http_client::StreamableHttpClientTransportConfig,
    },
};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU32, Ordering},
    },
};
use tokio_util::sync::CancellationToken;

pub const TOKEN: &str = "test-token-123";

/// A folder of its own that disappears with the test.
pub struct Folder(pub PathBuf);
impl Folder {
    pub fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!(
            "aero-mcp-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub struct TestHost {
    pub session: Mutex<Option<ProjectSession>>,
    pub studio: Arc<Studio>,
    pub saved: Mutex<u32>,
    pub exports: Mutex<Vec<ExportOrder>>,
    pub seen: Mutex<Vec<Activity>>,
    pub ideas: Mutex<Vec<Ideas>>,
    pub tracks: Mutex<Vec<MusicOrder>>,
    pub folder: Folder,
}

impl TestHost {
    pub fn new(session: Option<ProjectSession>, folder: Folder) -> Arc<Self> {
        let place = |name: &str| {
            let path = folder.0.join(name);
            std::fs::create_dir_all(&path).unwrap();
            path
        };
        Arc::new(Self {
            session: Mutex::new(session),
            studio: Arc::new(Studio::new(Places {
                ffmpeg: "ffmpeg".into(),
                cache: place("cache"),
                music: place("music"),
                sounds: place("sounds"),
                templates: place("templates"),
                titles: folder.0.join("titles.json"),
                taste: place("taste"),
                intros: place("intros"),
                ready: Path::new(env!("CARGO_MANIFEST_DIR")).join("../aero-studio/intros"),
            })),
            saved: Mutex::new(0),
            exports: Mutex::new(Vec::new()),
            seen: Mutex::new(Vec::new()),
            ideas: Mutex::new(Vec::new()),
            tracks: Mutex::new(Vec::new()),
            folder,
        })
    }
}

impl Host for TestHost {
    fn run(&self, op: &mut dyn FnMut(&mut ProjectSession) -> HostResult) -> HostResult {
        let mut guard = self.session.lock().unwrap();
        let session = guard.as_mut().ok_or("no project is open")?;
        let before = Left::of(session).map_err(|e| e.to_string())?;
        let outcome = op(session)?;
        if outcome.changed {
            self.studio.film_was_left(&before, session);
            *self.saved.lock().unwrap() += 1;
        }
        Ok(outcome)
    }
    fn studio(&self) -> Result<Arc<Studio>, String> {
        Ok(self.studio.clone())
    }
    fn export(&self, order: ExportOrder) -> Result<Value, String> {
        let mut exports = self.exports.lock().unwrap();
        exports.push(order);
        Ok(json!({ "job": exports.len() }))
    }
    fn picture(&self, frame: u64) -> Result<String, String> {
        Ok(format!("film {frame}.jpg"))
    }
    fn make_music(&self, order: MusicOrder) -> Result<Value, String> {
        let told = json!({ "job": 7, "seconds": order.seconds, "peak": order.peak_ms.map(|ms| ms / 1000) });
        self.tracks.lock().unwrap().push(order);
        Ok(told)
    }
    fn suggest(&self, ideas: Ideas) -> Result<(), String> {
        self.ideas.lock().unwrap().push(ideas);
        Ok(())
    }
    fn job_status(&self, job: u32) -> Result<Value, String> {
        Ok(json!({ "job": job, "state": "done" }))
    }
    fn cancel_job(&self, job: u32) -> Result<Value, String> {
        Ok(json!({ "job": job, "cancel_requested": true }))
    }
    fn activity(&self, activity: Activity) {
        self.seen.lock().unwrap().push(activity);
    }
}

pub fn has_ffmpeg() -> bool {
    let found = Command::new("ffmpeg").arg("-version").output().is_ok();
    if !found {
        eprintln!("ffmpeg not found; skipping");
    }
    found
}

/// Twelve seconds of a camera sliding over a landscape of its own.
fn film_a_flight(path: &Path, seed: u32, frames: u32) {
    let (x, y) = match seed % 4 {
        0 => ("n*0.8", "120"),
        1 => ("600-n*0.8", "120"),
        2 => ("300", "n*0.5"),
        _ => ("300", "240-n*0.5"),
    };
    let filter = format!(
        "noise=all_seed={seed}:alls=100:allf=p,gblur=sigma=9,eq=contrast=6:saturation=2,loop=-1:1,\
         crop=640:360:x='{x}':y='{y}',fps=30000/1001,format=yuv420p"
    );
    let output = Command::new("ffmpeg")
        .args(["-v", "error", "-y", "-f", "lavfi", "-i"])
        .arg("color=c=gray:s=1280x640:r=30000/1001:d=0.03")
        .args(["-vf", &filter, "-frames:v", &frames.to_string()])
        .args(["-c:v", "libx264", "-preset", "ultrafast", "-g", "30"])
        .arg(path)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

pub fn media(id: u64, path: PathBuf, frames: u64) -> MediaDescriptor {
    let rate = Rational32::new(30_000, 1001);
    let base = Rational32::new(1001, 30_000);
    MediaDescriptor {
        id: MediaId(id),
        original_path: path,
        proxy_path: None,
        frame_rate: rate,
        time_base: base,
        frame_count: frames,
        duration: SrcTime::new(frames as i64, base),
        resolution: Resolution {
            width: 640,
            height: 360,
        },
        has_audio: false,
        dji_summary: None,
        filmed_on: None,
        srt_path: None,
        role: Default::default(),
    }
}

/// An empty project; its one video is only a name.
pub fn paper_session() -> ProjectSession {
    let mut s = empty();
    s.register_media(media(2, "C:/private/folder/clip.mp4".into(), 10_000))
        .unwrap();
    s
}

pub fn empty() -> ProjectSession {
    ProjectSession::new(
        ProjectId(1),
        FrameRate::Fps29_97,
        Resolution {
            width: 640,
            height: 360,
        },
    )
}

/// A project with six short flights that exist.
pub fn real_host() -> Arc<TestHost> {
    let folder = Folder::new();
    let private = folder.0.join("private");
    std::fs::create_dir_all(&private).unwrap();
    let paths: Vec<PathBuf> = (1..=6)
        .map(|n| private.join(format!("FLIGHT_{n}.mp4")))
        .collect();
    std::thread::scope(|scope| {
        for (n, path) in paths.iter().enumerate() {
            scope.spawn(move || film_a_flight(path, n as u32 + 1, 360));
        }
    });
    let mut session = empty();
    for (n, path) in paths.into_iter().enumerate() {
        session
            .register_media(media(n as u64 + 1, path, 360))
            .unwrap();
    }
    TestHost::new(Some(session), folder)
}

pub async fn start(host: Arc<dyn Host>) -> (String, CancellationToken) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let ct = CancellationToken::new();
    tokio::spawn(serve_http(
        host,
        listener,
        ServeConfig {
            token: TOKEN.into(),
            only_looking: false,
        },
        ct.clone(),
    ));
    (format!("http://{addr}/mcp"), ct)
}

pub type Client = RunningService<RoleClient, ClientConfig>;

pub async fn client(uri: &str) -> Client {
    let transport = StreamableHttpClientTransport::from_config(
        StreamableHttpClientTransportConfig::with_uri(uri.to_string()).auth_header(TOKEN),
    );
    ClientConfig::default().serve(transport).await.unwrap()
}

pub struct Answer {
    pub failed: bool,
    pub value: Value,
    /// JPEG pictures, still in base64.
    pub pictures: Vec<String>,
}

/// Asks, and asks again when the app says that it is still at work, as a busy
/// computer makes it do.
pub async fn ask(c: &Client, tool: &'static str, args: Value) -> Answer {
    let mut answer = ask_once(c, tool, args.clone()).await;
    for _ in 0..5 {
        if !answer.value.to_string().contains("; call again") {
            break;
        }
        answer = ask_once(c, tool, args.clone()).await;
    }
    answer
}

async fn ask_once(c: &Client, tool: &'static str, args: Value) -> Answer {
    let args = args.as_object().cloned().unwrap_or_default();
    let result = c
        .call_tool(CallToolRequestParams::new(tool).with_arguments(args))
        .await
        .unwrap();
    let text = result
        .content
        .iter()
        .find_map(|c| c.as_text().map(|t| t.text.clone()))
        .unwrap_or_default();
    let pictures = result
        .content
        .iter()
        .filter_map(|c| c.as_image())
        .map(|image| {
            assert_eq!(image.mime_type, "image/jpeg");
            image.data.clone()
        })
        .collect();
    Answer {
        failed: result.is_error == Some(true),
        value: serde_json::from_str(&text).unwrap_or(Value::String(text)),
        pictures,
    }
}

/// Call a tool that has to work.
pub async fn good(c: &Client, tool: &'static str, args: Value) -> Value {
    let answer = ask(c, tool, args).await;
    assert!(!answer.failed, "{tool}: {}", answer.value);
    answer.value
}

/// Call a tool that has to refuse, and say why.
pub async fn refused(c: &Client, tool: &'static str, args: Value) -> String {
    let answer = ask(c, tool, args.clone()).await;
    assert!(answer.failed, "{tool} accepted {args}: {}", answer.value);
    answer.value.as_str().unwrap_or_default().to_owned()
}
