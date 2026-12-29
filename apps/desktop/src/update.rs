//! A newer AeroDirector: look on GitHub, fetch its installer and start it.
//!
//! Only a normal release counts: `releases/latest` never answers with a draft
//! or a pre-release, and both are refused here once more. Looking sends
//! nothing but an ordinary request for that public page and can be switched
//! off. The installer comes from this project's own releases only and has to
//! match the `.sha256` file published beside it. That finds a damaged
//! download; it does not protect from a release that was itself forged.

use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex, MutexGuard},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use specta::Type;
use tauri::{AppHandle, Manager, State};

use super::{ApiError, AppState, crew, film::aside, film::fail, jobs};

const LATEST: &str = "https://api.github.com/repos/spekulanter/aerodirector/releases/latest";
const FILES: &str = "https://github.com/spekulanter/aerodirector/releases/download/";
/// An installer is about 100 MB; anything near this is not one.
const MOST_BYTES: u64 = 600 << 20;
const MOST_NOTES: usize = 6_000;

/// What the person sees about this program.
#[derive(Clone, Debug, Serialize, Type)]
pub struct AboutApp {
    pub version: String,
    /// Started from where the installer put it. Any other copy does not look
    /// for new versions by itself.
    pub installed: bool,
    /// Look for a new version at every start.
    pub automatic: bool,
    /// FFmpeg was found; without it no video can be read.
    pub has_ffmpeg: bool,
    pub newer: Option<NewVersion>,
}

#[derive(Clone, Debug, Serialize, Type)]
pub struct NewVersion {
    pub version: String,
    pub notes: String,
    #[specta(type = u32)]
    pub bytes: u64,
    /// How much of it is here, while it is being fetched.
    #[specta(type = Option<u32>)]
    pub done: Option<u64>,
    /// Fetched and checked.
    pub ready: bool,
    pub trouble: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Release {
    version: String,
    notes: String,
    file: String,
    url: String,
    sum_url: String,
    bytes: u64,
}

#[derive(Clone, Debug, Default)]
enum Step {
    #[default]
    Found,
    Fetching(u64),
    Ready(PathBuf, String),
    Failed(String),
}

#[derive(Default)]
struct Known {
    release: Option<Release>,
    step: Step,
}

#[derive(Clone, Default)]
pub struct UpdateState(Arc<Mutex<Known>>);

impl UpdateState {
    fn known(&self) -> MutexGuard<'_, Known> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn newer(&self) -> Option<NewVersion> {
        let known = self.known();
        let release = known.release.as_ref()?;
        Some(NewVersion {
            version: release.version.clone(),
            notes: release.notes.clone(),
            bytes: release.bytes,
            done: match known.step {
                Step::Fetching(done) => Some(done),
                _ => None,
            },
            ready: matches!(known.step, Step::Ready(..)),
            trouble: match &known.step {
                Step::Failed(code) => Some(code.clone()),
                _ => None,
            },
        })
    }
}

/// Where releases are. Tests bring their own place on this computer.
#[derive(Clone)]
struct Origin {
    latest: String,
    files: String,
    /// Files may be handed on to GitHub's own storage, and nowhere else.
    github: bool,
}

impl Origin {
    fn github() -> Self {
        Self {
            latest: LATEST.into(),
            files: FILES.into(),
            github: true,
        }
    }

    fn http(&self, most: Duration) -> Result<reqwest::blocking::Client, String> {
        let github = self.github;
        let onward = reqwest::redirect::Policy::custom(move |next| {
            let known = next.url().scheme() == "https"
                && next.url().host_str().is_some_and(|host| {
                    host == "github.com"
                        || host == "api.github.com"
                        || host.ends_with(".githubusercontent.com")
                });
            if github && known && next.previous().len() < 6 {
                next.follow()
            } else {
                next.stop()
            }
        });
        reqwest::blocking::Client::builder()
            .user_agent("AeroDirector")
            .connect_timeout(Duration::from_secs(10))
            .timeout(most)
            .redirect(onward)
            .build()
            .map_err(|_| UNREACHABLE.to_owned())
    }

    /// The newest normal release, when it is newer than this program.
    fn look(&self, mine: &str) -> Result<Option<Release>, String> {
        let answer = self
            .http(Duration::from_secs(20))?
            .get(&self.latest)
            .header("Accept", "application/vnd.github+json")
            .send()
            .map_err(|_| UNREACHABLE.to_owned())?;
        if answer.status().as_u16() == 404 {
            return Ok(None); // nothing was released yet
        }
        if !answer.status().is_success() {
            return Err(UNREACHABLE.into());
        }
        let told: Told = answer.json().map_err(|_| UNREACHABLE.to_owned())?;
        Ok(self.release(told).filter(|r| is_newer(&r.version, mine)))
    }

    fn release(&self, told: Told) -> Option<Release> {
        if told.draft || told.prerelease {
            return None;
        }
        let version = told.tag_name.strip_prefix('v')?.to_owned();
        numbers(&version)?;
        let file = format!("AeroDirector-{version}-setup.exe");
        let asset = |name: &str| {
            let found = told.assets.iter().find(|a| a.name == name)?;
            // The address is ours, not whatever the answer names.
            let url = format!("{}v{version}/{name}", self.files);
            (found.browser_download_url == url).then_some((url, found.size))
        };
        let (url, bytes) = asset(&file)?;
        let (sum_url, _) = asset(&format!("{file}.sha256"))?;
        Some(Release {
            notes: told
                .body
                .unwrap_or_default()
                .chars()
                .take(MOST_NOTES)
                .collect(),
            version,
            url,
            sum_url,
            bytes,
            file,
        })
    }

    /// Fetch the installer into `folder` and check it.
    fn fetch(
        &self,
        release: &Release,
        folder: &Path,
        mut done: impl FnMut(u64),
    ) -> Result<(PathBuf, String), String> {
        let broken = |_| BROKEN.to_owned();
        let http = self.http(Duration::from_secs(60 * 30))?;
        let get = |url: &str| {
            http.get(url)
                .send()
                .and_then(reqwest::blocking::Response::error_for_status)
                .map_err(|_| UNREACHABLE.to_owned())
        };
        let mut told = String::new();
        get(&release.sum_url)?
            .take(4_096)
            .read_to_string(&mut told)
            .map_err(broken)?;
        let sum = sum_in(&told).ok_or_else(|| DAMAGED.to_owned())?;

        let _ = std::fs::remove_dir_all(folder);
        std::fs::create_dir_all(folder).map_err(|_| NO_ROOM.to_owned())?;
        let part = folder.join("part");
        let mut file = std::fs::File::create(&part).map_err(|_| NO_ROOM.to_owned())?;
        let mut from = get(&release.url)?.take(MOST_BYTES);
        let mut hash = Sha256::new();
        let mut piece = vec![0; 1 << 16];
        let mut all = 0_u64;
        loop {
            let n = from.read(&mut piece).map_err(broken)?;
            if n == 0 {
                break;
            }
            file.write_all(&piece[..n])
                .map_err(|_| NO_ROOM.to_owned())?;
            hash.update(&piece[..n]);
            all += n as u64;
            done(all);
        }
        file.sync_all().map_err(|_| NO_ROOM.to_owned())?;
        drop(file);
        if hex(&hash.finalize()) != sum {
            let _ = std::fs::remove_dir_all(folder);
            return Err(DAMAGED.into());
        }
        let installer = folder.join(&release.file);
        std::fs::rename(&part, &installer).map_err(|_| NO_ROOM.to_owned())?;
        Ok((installer, sum))
    }
}

const UNREACHABLE: &str = "update_unreachable";
const BROKEN: &str = "update_broken";
const DAMAGED: &str = "update_damaged";
const NO_ROOM: &str = "update_no_room";

#[derive(Deserialize)]
struct Told {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    body: Option<String>,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    size: u64,
    browser_download_url: String,
}

/// `1.2.3` and nothing else, so `1.2.3-beta` is never offered.
fn numbers(version: &str) -> Option<[u32; 3]> {
    let mut parts = version.split('.');
    let mut next = || {
        let part = parts.next()?;
        let plain = !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit());
        plain.then(|| part.parse().ok()).flatten()
    };
    let found = [next()?, next()?, next()?];
    parts.next().is_none().then_some(found)
}

fn is_newer(theirs: &str, mine: &str) -> bool {
    matches!((numbers(theirs), numbers(mine)), (Some(a), Some(b)) if a > b)
}

/// The first SHA-256 in a `.sha256` file.
fn sum_in(text: &str) -> Option<String> {
    text.split_whitespace()
        .find(|word| word.len() == 64 && word.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(str::to_ascii_lowercase)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn sum_of(path: &Path) -> std::io::Result<String> {
    let mut hash = Sha256::new();
    std::io::copy(&mut std::fs::File::open(path)?, &mut hash)?;
    Ok(hex(&hash.finalize()))
}

/// The installer leaves its uninstaller beside the program.
fn is_installed() -> bool {
    std::env::current_exe()
        .ok()
        .and_then(|app| Some(app.parent()?.join("uninstall.exe").is_file()))
        .unwrap_or(false)
}

#[derive(Serialize, Deserialize)]
struct Settings {
    automatic: bool,
}

fn settings_file(app: &AppHandle) -> Result<PathBuf, ApiError> {
    let folder = app
        .path()
        .app_config_dir()
        .map_err(|_| fail("io", "no folder for settings"))?;
    Ok(folder.join("updates.json"))
}

fn is_automatic(app: &AppHandle) -> bool {
    settings_file(app)
        .ok()
        .and_then(|path| std::fs::read(path).ok())
        .and_then(|bytes| serde_json::from_slice::<Settings>(&bytes).ok())
        .is_none_or(|settings| settings.automatic)
}

fn folder(app: &AppHandle) -> Result<PathBuf, ApiError> {
    app.path()
        .app_cache_dir()
        .map(|cache| cache.join("update"))
        .map_err(|_| fail("io", "no folder for the update"))
}

/// The installer is not needed any more once the new version runs. One that
/// still closes itself stays until the next start.
pub(crate) fn tidy(app: &AppHandle) {
    if let Ok(folder) = folder(app) {
        let _ = std::fs::remove_dir_all(folder);
    }
}

fn about(app: &AppHandle, state: &UpdateState) -> AboutApp {
    AboutApp {
        version: app.package_info().version.to_string(),
        installed: is_installed(),
        automatic: is_automatic(app),
        has_ffmpeg: aero_media::tools::are_there(),
        newer: state.newer(),
    }
}

#[tauri::command]
#[specta::specta]
pub fn about_app(app: AppHandle, state: State<'_, UpdateState>) -> AboutApp {
    about(&app, &state)
}

/// Ask GitHub now.
#[tauri::command]
#[specta::specta]
pub async fn update_look(app: AppHandle) -> Result<AboutApp, ApiError> {
    aside(move || {
        let state = app.state::<UpdateState>();
        if matches!(state.known().step, Step::Fetching(_)) {
            return Ok(about(&app, &state));
        }
        let mine = app.package_info().version.to_string();
        let found = Origin::github()
            .look(&mine)
            .map_err(|code| fail(&code, "GitHub did not answer"))?;
        let mut known = state.known();
        if known.release != found {
            *known = Known {
                release: found,
                step: Step::Found,
            };
        }
        drop(known);
        Ok(about(&app, &state))
    })
    .await
}

/// Fetch the new version. `about_app` tells how far it is.
#[tauri::command]
#[specta::specta]
pub fn update_fetch(app: AppHandle, state: State<'_, UpdateState>) -> Result<AboutApp, ApiError> {
    let folder = folder(&app)?;
    let mut known = state.known();
    let release = known
        .release
        .clone()
        .ok_or_else(|| fail("no_update", "there is no newer version"))?;
    if !matches!(known.step, Step::Fetching(_) | Step::Ready(..)) {
        known.step = Step::Fetching(0);
        let state = state.inner().clone();
        std::thread::spawn(move || {
            let ended = Origin::github().fetch(&release, &folder, |done| {
                state.known().step = Step::Fetching(done);
            });
            state.known().step = match ended {
                Ok((installer, sum)) => Step::Ready(installer, sum),
                Err(code) => Step::Failed(code),
            };
        });
    }
    drop(known);
    Ok(about(&app, &state))
}

/// Start the installer and close. It shows only its progress, keeps films and
/// settings, and opens the new version.
#[tauri::command]
#[specta::specta]
pub async fn update_install(app: AppHandle) -> Result<(), ApiError> {
    aside(move || {
        let state = app.state::<UpdateState>();
        let Step::Ready(installer, sum) = state.known().step.clone() else {
            return Err(fail("no_update", "the new version is not here yet"));
        };
        if jobs::at_work(&app.state::<AppState>()) || crew::at_work(&app.state()) {
            return Err(fail("update_busy", "work is still going on"));
        }
        if sum_of(&installer).ok().as_deref() != Some(sum.as_str()) {
            state.known().step = Step::Failed(DAMAGED.into());
            return Err(fail(DAMAGED, "the installer changed after the check"));
        }
        let folder = folder(&app)?;
        Command::new(&installer)
            .args(["/P", "/R", "/UPDATE"])
            // Not the program's own folder, which is about to be replaced.
            .current_dir(folder)
            .spawn()
            .map_err(|_| fail("update_blocked", "the installer did not start"))?;
        app.exit(0);
        Ok(())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub fn update_automatic(app: AppHandle, on: bool) -> Result<(), ApiError> {
    let path = settings_file(&app)?;
    let keep = || -> std::io::Result<()> {
        if let Some(folder) = path.parent() {
            std::fs::create_dir_all(folder)?;
        }
        std::fs::write(&path, serde_json::to_vec(&Settings { automatic: on })?)
    };
    keep().map_err(|_| fail("io", "the setting was not saved"))
}

/// Let Windows' own package manager install FFmpeg, in a window of its own
/// where the person sees and confirms what it does.
#[tauri::command]
#[specta::specta]
pub fn ffmpeg_install() -> Result<(), ApiError> {
    let mut winget = Command::new("winget");
    winget.args([
        "install",
        "--id",
        "Gyan.FFmpeg",
        "--exact",
        "--source",
        "winget",
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_CONSOLE: u32 = 0x10;
        winget.creation_flags(CREATE_NEW_CONSOLE);
    }
    winget
        .spawn()
        .map(drop)
        .map_err(|_| fail("no_winget", "winget did not start"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    /// Serves `(path, status, body)` on this computer.
    fn serve(pages: Vec<(String, u16, Vec<u8>)>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut asked = [0; 2048];
                let n = stream.read(&mut asked).unwrap_or(0);
                let asked = String::from_utf8_lossy(&asked[..n]).into_owned();
                let path = asked.split(' ').nth(1).unwrap_or("").to_owned();
                let nothing = (path.clone(), 404, Vec::new());
                let (_, status, body) = pages.iter().find(|p| p.0 == path).unwrap_or(&nothing);
                let head = format!(
                    "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(body);
            }
        });
        address
    }

    fn origin(address: &str) -> Origin {
        Origin {
            latest: format!("{address}/latest"),
            files: format!("{address}/files/"),
            github: false,
        }
    }

    fn told(address: &str, version: &str, extra: &str) -> Vec<u8> {
        let file = format!("AeroDirector-{version}-setup.exe");
        let asset = |name: &str| {
            format!(
                r#"{{"name":"{name}","size":9,"browser_download_url":"{address}/files/v{version}/{name}"}}"#
            )
        };
        format!(
            r#"{{"tag_name":"v{version}","body":"Novinky"{extra},"assets":[{},{}]}}"#,
            asset(&file),
            asset(&format!("{file}.sha256"))
        )
        .into_bytes()
    }

    #[test]
    fn versions_compare_as_numbers_and_only_whole_ones_count() {
        assert!(is_newer("0.10.0", "0.9.9"));
        assert!(!is_newer("0.2.0", "0.2.0"));
        assert!(!is_newer("0.1.9", "0.2.0"));
        for odd in ["0.3.0-beta", "0.3", "0.3.0.1", "", "0.3.x", "+1.0.0"] {
            assert!(!is_newer(odd, "0.2.0"), "{odd}");
        }
    }

    #[test]
    fn a_normal_release_is_found_and_a_pre_release_is_not() {
        let place = "http://here";
        let read = |body: Vec<u8>| origin(place).release(serde_json::from_slice(&body).unwrap());
        let found = read(told(place, "0.3.0", "")).unwrap();
        assert_eq!(found.version, "0.3.0");
        assert_eq!(found.notes, "Novinky");
        assert_eq!(read(told(place, "0.3.0", r#","prerelease":true"#)), None);
        assert_eq!(read(told(place, "0.3.0", r#","draft":true"#)), None);
        assert_eq!(read(told(place, "0.3.0-rc1", "")), None);
        assert_eq!(read(told("http://elsewhere", "0.3.0", "")), None);
        assert_eq!(read(br#"{"tag_name":"v0.3.0","body":null}"#.to_vec()), None);
    }

    #[test]
    fn nothing_released_is_no_trouble_but_silence_is() {
        let address = serve(vec![("/other".into(), 200, Vec::new())]);
        assert_eq!(origin(&address).look("0.2.0"), Ok(None));
        let address = serve(vec![("/latest".into(), 500, Vec::new())]);
        assert_eq!(origin(&address).look("0.2.0"), Err(UNREACHABLE.into()));
        assert_eq!(
            origin("http://127.0.0.1:1").look("0.2.0"),
            Err(UNREACHABLE.into())
        );
    }

    #[test]
    fn the_installer_is_kept_only_when_it_matches_its_sum() {
        let setup = b"installer".to_vec();
        let good = format!(
            "{}  AeroDirector-0.3.0-setup.exe\n",
            hex(&Sha256::digest(&setup))
        );
        for (sum, fine) in [(good, true), ("0".repeat(64), false), ("odd".into(), false)] {
            let at = "/files/v0.3.0/AeroDirector-0.3.0-setup.exe";
            let address = serve(vec![
                (at.into(), 200, setup.clone()),
                (format!("{at}.sha256"), 200, sum.into_bytes()),
            ]);
            let origin = origin(&address);
            let release = origin
                .release(serde_json::from_slice(&told(&address, "0.3.0", "")).unwrap())
                .unwrap();
            let folder = std::env::temp_dir().join(format!(
                "aero-update-{}-{}",
                std::process::id(),
                address.rsplit(':').next().unwrap()
            ));
            let mut seen = 0;
            let ended = origin.fetch(&release, &folder, |done| seen = done);
            if fine {
                let (path, sum) = ended.unwrap();
                assert_eq!(std::fs::read(&path).unwrap(), setup);
                assert_eq!(sum_of(&path).unwrap(), sum);
                assert_eq!(seen, 9);
            } else {
                assert_eq!(ended, Err(DAMAGED.into()));
                assert!(!folder.exists());
            }
            let _ = std::fs::remove_dir_all(&folder);
        }
    }
}
