//! The videos of the built-in openings and closings: fetched from the
//! project's releases when the person wants them, and deleted again. The
//! installer asks which drones they fly and leaves the answer beside the
//! program; what belongs to it comes by itself, also with a later version.

use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
    time::Duration,
};

use aero_studio::{Drone, Quality, ReadyFile, Studio, offered_files, ready_files};
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Manager, State};

use super::{
    ApiError, AppState,
    download::{self, Expected, FILES, Trouble},
    film::{aside, fail, intro_error, with_project},
    mcp::{self, internal},
};

/// The release that holds the videos. It is marked as a pre-release, so nobody
/// is ever offered it as a new version of the program.
const RELEASE: &str = "intra/";
/// A stand-in for GitHub, for trying the app without it. Only an address on
/// this computer is taken.
const STAND_IN: &str = "AERODIRECTOR_INTROS_STAND_IN";
/// Written by the installer beside the program.
const WISH: &str = "intros.txt";
/// Where the installer puts videos that lay beside it in a folder `intra`,
/// under the names they are published with. What is right there does not have
/// to be fetched.
const BESIDE: &str = "beside";

pub(crate) fn folder(app: &AppHandle) -> Result<PathBuf, ApiError> {
    let data = app
        .path()
        .app_data_dir()
        .map_err(|_| internal("data dir"))?;
    Ok(data.join("intros").join("ready"))
}

/// What the person sees of the fetching.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Type)]
pub struct IntroFetch {
    /// The one on its way, such as `svetlo@4k`.
    pub now: Option<String>,
    #[specta(type = u32)]
    pub done: u64,
    #[specta(type = u32)]
    pub bytes: u64,
    /// Those that come after it.
    pub waiting: Vec<String>,
    /// Why it stopped. What was waiting still is.
    pub trouble: Option<String>,
}

/// What lasts from one start to the next.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
struct Kept {
    /// The last answer of the installer that was looked at.
    wish: String,
    /// Everything that was asked for because of it, so that what the person
    /// deleted does not come back.
    offered: BTreeSet<String>,
    waiting: Vec<String>,
}

#[derive(Default)]
struct Desk {
    kept: Kept,
    now: Option<(&'static ReadyFile, u64)>,
    trouble: Option<Trouble>,
    /// A thread is at work.
    working: bool,
    stop: bool,
}

#[derive(Clone, Default)]
pub struct IntroState(Arc<Mutex<Desk>>);

impl IntroState {
    fn desk(&self) -> MutexGuard<'_, Desk> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn told(&self) -> IntroFetch {
        let desk = self.desk();
        IntroFetch {
            now: desk.now.map(|(file, _)| file.key()),
            done: desk.now.map_or(0, |(_, done)| done),
            bytes: desk.now.map_or(0, |(file, _)| file.bytes),
            waiting: desk.kept.waiting.clone(),
            trouble: desk.trouble.map(|t| code(t).to_owned()),
        }
    }
}

fn code(trouble: Trouble) -> &'static str {
    match trouble {
        Trouble::Unreachable => "intro_unreachable",
        Trouble::Broken | Trouble::Stopped => "intro_broken",
        Trouble::Damaged => "intro_damaged",
        Trouble::NoRoom => "intro_no_room",
    }
}

fn file_of(key: &str) -> Option<&'static ReadyFile> {
    ready_files().iter().find(|f| f.key() == key)
}

/// The size of this opening that is published. Once there is a bigger one, a
/// smaller one cannot be fetched any more.
fn published(file: &ReadyFile) -> Option<&'static ReadyFile> {
    offered_files().find(|f| f.id == file.id)
}

/// The answer of the installer: the drones, in any order.
/// Words it does not know are left out, for example the time of the answer.
fn wished(wish: &str) -> Vec<&'static ReadyFile> {
    let has = |word: &str| wish.split_whitespace().any(|w| w == word);
    let drone = |drone: Drone| {
        has(match drone {
            Drone::Any => "any",
            Drone::Mini3 => "mini3",
            Drone::Mini4 => "mini4",
            Drone::Mini5 => "mini5",
            Drone::FimiMini => "fimimini",
            Drone::FimiX8 => "fimix8",
        })
    };
    offered_files().filter(|f| drone(f.drone)).collect()
}

impl Kept {
    /// What has to be fetched at a start: the rest of the last time, what the
    /// installer was told and was not asked for yet, and new versions of
    /// videos that are here.
    fn begin(
        &mut self,
        wish: &str,
        here: impl Fn(&ReadyFile) -> bool,
        old: impl Fn(&ReadyFile) -> bool,
    ) {
        if self.wish != wish {
            wish.clone_into(&mut self.wish);
            self.offered.clear();
        }
        let mut add: Vec<String> = Vec::new();
        for file in wished(wish) {
            if self.offered.insert(file.key()) {
                add.push(file.key());
            }
        }
        add.extend(ready_files().iter().filter(|f| old(f)).map(ReadyFile::key));
        self.waiting.append(&mut add);
        for key in &mut self.waiting {
            if let Some(file) = file_of(key).and_then(published) {
                *key = file.key();
            }
        }
        self.tidy(here);
    }

    /// Everything once, and nothing that is unknown or already here.
    fn tidy(&mut self, here: impl Fn(&ReadyFile) -> bool) {
        let mut seen = BTreeSet::new();
        self.waiting
            .retain(|key| file_of(key).is_some_and(|f| !here(f)) && seen.insert(key.clone()));
    }
}

fn kept_file(folder: &Path) -> PathBuf {
    folder.join("list.json")
}

fn read(folder: &Path) -> Kept {
    std::fs::read(kept_file(folder))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn keep(folder: &Path, kept: &Kept) {
    let save = || -> std::io::Result<()> {
        std::fs::create_dir_all(folder)?;
        let part = folder.join("list.part");
        std::fs::write(&part, serde_json::to_vec_pretty(kept)?)?;
        std::fs::rename(part, kept_file(folder))
    };
    // Without it they are only not fetched by themselves next time.
    let _ = save();
}

/// Where the videos are published, and whether that is GitHub.
fn origin() -> (String, bool) {
    match std::env::var(STAND_IN) {
        Ok(address) if address.starts_with("http://127.0.0.1:") => (address, false),
        _ => (format!("{FILES}{RELEASE}"), true),
    }
}

/// Fetch one after another until nothing waits, somebody stops it or it fails.
fn work(state: &IntroState, studio: &Studio, (from, github): (&str, bool), mut came: impl FnMut()) {
    let folder = &studio.places().ready;
    loop {
        let file = {
            let mut desk = state.desk();
            desk.kept.tidy(|f| studio.ready_here(f));
            let next = desk.kept.waiting.first().and_then(|key| file_of(key));
            let Some(file) = next.filter(|_| !desk.stop) else {
                if desk.kept.waiting.is_empty() {
                    let _ = std::fs::remove_dir_all(folder.join(BESIDE));
                }
                desk.now = None;
                desk.working = false;
                keep(folder, &desk.kept);
                return;
            };
            desk.kept.waiting.remove(0);
            desk.now = Some((file, 0));
            file
        };
        let name = file.published_name();
        let to = studio.ready_path(file);
        let expected = Expected {
            sum: &file.sum,
            // One byte more tells a longer file from the right one.
            most: file.bytes + 1,
        };
        let go_on = |done| {
            let mut desk = state.desk();
            desk.now = Some((file, done));
            !desk.stop
        };
        let near = folder.join(BESIDE).join(&name);
        let ended = std::fs::create_dir_all(folder)
            .map_err(|_| Trouble::NoRoom)
            .and_then(|()| {
                if let Ok(here) = std::fs::File::open(&near)
                    && download::store(here, &to, &expected, go_on).is_ok()
                {
                    let _ = std::fs::remove_file(&near);
                    return Ok(());
                }
                let http = download::http(github, Duration::from_secs(60 * 30))?;
                download::save(&http, &format!("{from}{name}"), &to, &expected, go_on)
            });
        let mut desk = state.desk();
        desk.now = None;
        match ended {
            Ok(()) => {
                // An older version in another size is of no use any more.
                for old in ready_files().iter().filter(|f| f.id == file.id) {
                    if !studio.ready_here(old) {
                        let _ = std::fs::remove_file(studio.ready_path(old));
                    }
                }
                keep(folder, &desk.kept);
                drop(desk);
                came();
            }
            Err(trouble) => {
                // Stopped by the person: forgotten like the others.
                if trouble != Trouble::Stopped {
                    desk.kept.waiting.insert(0, file.key());
                    desk.trouble = Some(trouble);
                }
                desk.stop = true;
            }
        }
    }
}

fn start(app: &AppHandle, state: &IntroState) -> Result<(), ApiError> {
    let studio = mcp::studio(app)?;
    {
        let mut desk = state.desk();
        desk.stop = false;
        desk.trouble = None;
        if desk.working || desk.kept.waiting.is_empty() {
            return Ok(());
        }
        desk.working = true;
    }
    let (app, state) = (app.clone(), state.clone());
    std::thread::spawn(move || {
        let (from, github) = origin();
        work(&state, &studio, (&from, github), || {
            // A film that waits for this opening gets it back.
            let _ = with_project(&app.state::<AppState>(), |project| {
                studio.restore_intros(&mut project.session);
                Ok(())
            });
        });
    });
    Ok(())
}

/// At the start of the program.
pub(crate) fn begin(app: &AppHandle) {
    let Ok(studio) = mcp::studio(app) else { return };
    let state = app.state::<IntroState>();
    let folder = &studio.places().ready;
    let wish = std::env::current_exe()
        .ok()
        .and_then(|exe| std::fs::read_to_string(exe.with_file_name(WISH)).ok())
        .unwrap_or_default();
    let mut kept = read(folder);
    let old = |f: &ReadyFile| studio.ready_path(f).is_file() && !studio.ready_here(f);
    kept.begin(&wish, |f| studio.ready_here(f), old);
    if kept.waiting.is_empty() {
        let _ = std::fs::remove_dir_all(folder.join(BESIDE));
    }
    state.desk().kept = kept;
    let _ = start(app, &state);
}

#[tauri::command]
#[specta::specta]
pub fn intros_fetching(state: State<'_, IntroState>) -> IntroFetch {
    state.told()
}

/// Fetch these, such as `svetlo@4k`, after those that wait already. With none
/// it goes on after a trouble or a stop.
#[tauri::command]
#[specta::specta]
pub fn intros_fetch(
    app: AppHandle,
    state: State<'_, IntroState>,
    keys: Vec<String>,
) -> Result<IntroFetch, ApiError> {
    let studio = mcp::studio(&app)?;
    if keys.iter().any(|key| file_of(key).is_none()) {
        return Err(fail("intro_failed", "there is no such opening"));
    }
    {
        let mut desk = state.desk();
        let now = desk.now.map(|(file, _)| file.key());
        // What is asked for now comes before what comes by itself.
        let mut waiting: Vec<String> = keys
            .into_iter()
            .filter(|k| Some(k) != now.as_ref())
            .collect();
        waiting.append(&mut desk.kept.waiting);
        desk.kept.waiting = waiting;
        desk.kept.tidy(|f| studio.ready_here(f));
        keep(&studio.places().ready, &desk.kept);
    }
    start(&app, &state)?;
    Ok(state.told())
}

/// Stop and forget what is waiting.
#[tauri::command]
#[specta::specta]
pub fn intros_stop(app: AppHandle, state: State<'_, IntroState>) -> Result<IntroFetch, ApiError> {
    let studio = mcp::studio(&app)?;
    let mut desk = state.desk();
    desk.kept.waiting.clear();
    desk.trouble = None;
    desk.stop = desk.working;
    keep(&studio.places().ready, &desk.kept);
    drop(desk);
    Ok(state.told())
}

/// Delete the videos of a built-in opening from this computer, in one size or
/// in both. Films keep theirs, and it can be fetched again.
#[tauri::command]
#[specta::specta]
pub async fn intro_remove(
    app: AppHandle,
    id: String,
    quality: Option<Quality>,
) -> Result<(), ApiError> {
    aside(move || {
        let studio = mcp::studio(&app)?;
        studio.remove_ready(&id, quality).map_err(intro_error)?;
        let state = app.state::<IntroState>();
        let mut desk = state.desk();
        desk.kept.waiting.retain(|key| {
            file_of(key).is_none_or(|f| f.id != id || quality.is_some_and(|q| q != f.quality))
        });
        keep(&studio.places().ready, &desk.kept);
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::download::tests::serve;
    use aero_studio::Places;

    fn key(id: &str, quality: &str) -> String {
        format!("{id}@{quality}")
    }

    #[test]
    fn the_installer_says_which_drones() {
        let ids = |wish: &str| -> Vec<&str> { wished(wish).iter().map(|f| f.id).collect() };
        assert!(ids("").is_empty());
        assert!(ids("2026-12-30T10:00").is_empty());
        // More of them come with time.
        let fimi = ids("2026-12-30T10:00 fimix8");
        assert!(fimi.contains(&"makro8se") && fimi.iter().all(|id| id.ends_with("8se")));
        let all = ids("any mini3 mini4 mini5 fimimini fimix8");
        assert_eq!(all.len(), offered_files().count());
    }

    #[test]
    fn what_was_deleted_stays_away_until_the_installer_is_asked_again() {
        let mut kept = Kept::default();
        let nothing = |_: &ReadyFile| false;
        kept.begin("a mini4", nothing, nothing);
        let ids = |kept: &Kept| -> Vec<&str> {
            kept.waiting
                .iter()
                .map(|k| file_of(k).unwrap().id)
                .collect()
        };
        let all = kept.waiting.len();
        assert!(ids(&kept).contains(&"vrstvy") && ids(&kept).contains(&"dovnutra4"));
        // One came, the others are still on their way.
        kept.begin("a mini4", |f| f.id == "vrstvy", nothing);
        assert_eq!(kept.waiting.len(), all - 1);
        assert!(!ids(&kept).contains(&"vrstvy"));
        // All came and were deleted.
        kept.waiting.clear();
        kept.begin("a mini4", nothing, nothing);
        assert!(kept.waiting.is_empty());
        // A video that has changed since comes again, once.
        kept.begin("a mini4", nothing, |f| f.id == "vrstvy");
        assert_eq!(ids(&kept), ["vrstvy"]);
        // The installer was started once more.
        kept.waiting.clear();
        kept.begin("b mini4", nothing, nothing);
        assert_eq!(kept.waiting.len(), all);
        kept.waiting.push("no-such@2k".into());
        kept.tidy(nothing);
        assert_eq!(kept.waiting.len(), all);
    }

    #[test]
    fn what_waits_in_a_size_that_is_gone_comes_in_the_published_one() {
        let nothing = |_: &ReadyFile| false;
        let small = file_of(&key("makro3", "2k")).unwrap();
        let big = published(small).unwrap();
        assert_eq!(big.key(), key("makro3", "4k"));
        let mut kept = Kept {
            waiting: vec![small.key()],
            ..Kept::default()
        };
        kept.begin("", nothing, nothing);
        assert_eq!(kept.waiting, [big.key()]);
        // The same for an older version that is still on the computer.
        kept.waiting.clear();
        kept.begin("", nothing, |f| f == small);
        assert_eq!(kept.waiting, [big.key()]);
        kept.begin("", |f| f == big, |f| f == small);
        assert!(kept.waiting.is_empty());
    }

    #[test]
    fn they_come_one_after_another_and_a_wrong_one_stops_them() {
        let folder = std::env::temp_dir().join(format!("aero-fetch-{}", std::process::id()));
        let place = |name: &str| folder.join(name);
        let studio = Studio::new(Places {
            ffmpeg: "ffmpeg".into(),
            cache: place("cache"),
            music: place("music"),
            sounds: place("sounds"),
            templates: place("templates"),
            titles: place("titles.json"),
            taste: place("taste"),
            intros: place("intros"),
            ready: place("ready"),
        });
        let small = |id: &str| file_of(&key(id, "2k")).unwrap();
        let sources = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../crates/aero-studio/intros");
        let body = |id: &str| std::fs::read(sources.join(small(id).file_name())).unwrap();
        let page =
            |id: &str, body: Vec<u8>| (format!("/{}", small(id).published_name()), 200, body);
        let mut cut = body("prelet");
        cut.pop();
        let from = serve(vec![page("nalet", body("nalet")), page("prelet", cut)]);

        let state = IntroState::default();
        state.desk().kept.waiting = ["nalet", "prelet", "odlet"].map(|id| key(id, "2k")).into();
        state.desk().working = true;
        let mut came = 0;
        work(&state, &studio, (&format!("{from}/"), false), || came += 1);
        assert_eq!(came, 1);
        assert!(studio.ready_here(small("nalet")));
        assert!(!studio.ready_path(small("prelet")).exists());
        let told = state.told();
        assert_eq!(told.trouble.as_deref(), Some("intro_damaged"));
        assert_eq!(told.waiting, ["prelet", "odlet"].map(|id| key(id, "2k")));
        assert_eq!((told.now, state.desk().working), (None, false));
        // The next start goes on with them.
        assert_eq!(read(&place("ready")).waiting, told.waiting);

        studio.remove_ready("nalet", Some(Quality::K4)).unwrap();
        assert!(studio.ready_here(small("nalet")));
        studio.remove_ready("nalet", None).unwrap();
        studio.remove_ready("nalet", None).unwrap();
        assert!(!studio.ready_here(small("nalet")));
        assert!(studio.remove_ready("no-such", None).is_err());

        // From the installer: the right one is taken, a wrong one is fetched, and
        // what nobody asked for does not stay.
        let near = place("ready").join(BESIDE);
        let beside = |id: &str, body: &[u8]| {
            std::fs::create_dir_all(&near).unwrap();
            std::fs::write(near.join(small(id).published_name()), body).unwrap();
        };
        beside("prelet", &body("prelet"));
        beside("nalet", b"something else");
        beside("odlet", &body("odlet"));
        state.desk().kept.waiting = ["prelet", "nalet"].map(|id| key(id, "2k")).into();
        state.desk().stop = false;
        state.desk().trouble = None;
        work(&state, &studio, (&format!("{from}/"), false), || came += 1);
        assert_eq!((came, state.told().trouble), (3, None));
        assert!(studio.ready_here(small("prelet")) && studio.ready_here(small("nalet")));
        assert!(!studio.ready_path(small("odlet")).exists() && !near.exists());
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
