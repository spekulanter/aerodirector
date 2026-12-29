//! Videos a film still waits for.
//!
//! Preparing long videos takes a while. When the app is closed meanwhile, or
//! another film is opened, the rest is taken in as soon as the film is opened
//! again. The list is kept here and not in the film: a film may come from
//! somebody else and must not make the app read files the person never chose.

use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};

use tauri::{AppHandle, Manager};

use super::{
    ApiError, AppState,
    film::{aside, with_project},
};

const MOST_FILMS: usize = 60;

type List = BTreeMap<PathBuf, Vec<String>>;

#[derive(Default)]
pub struct WaitingState {
    /// What is being taken in right now, by the number of its job.
    now: Mutex<BTreeMap<u32, (PathBuf, Vec<String>)>>,
    /// Held while the file is changed.
    file: Mutex<()>,
}

fn held<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    let folder = app.path().app_config_dir().ok()?;
    Some(folder.join("waiting.json"))
}

fn read(file: &Path) -> List {
    std::fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn change(app: &AppHandle, change: impl FnOnce(&mut List)) {
    let state = app.state::<WaitingState>();
    let _alone = held(&state.file);
    let Some(file) = file(app) else { return };
    let before = read(&file);
    let mut list = before.clone();
    change(&mut list);
    list.retain(|_, paths| !paths.is_empty());
    while list.len() > MOST_FILMS {
        list.pop_first();
    }
    if list == before {
        return;
    }
    if let Ok(text) = serde_json::to_vec(&list) {
        let _ = file.parent().map(std::fs::create_dir_all);
        let _ = std::fs::write(file, text);
    }
}

fn add(list: &mut List, film: &Path, paths: &[String]) {
    let waiting = list.entry(film.to_owned()).or_default();
    for path in paths {
        if !waiting.contains(path) {
            waiting.push(path.clone());
        }
    }
}

fn take(list: &mut List, film: &Path, paths: &[String]) {
    if let Some(waiting) = list.get_mut(film) {
        waiting.retain(|path| !paths.contains(path));
    }
}

/// Written down before the work begins.
pub(crate) fn begin(app: &AppHandle, film: &Path, paths: &[String]) {
    change(app, |list| add(list, film, paths));
}

/// The job with these videos has a number now.
pub(crate) fn started(app: &AppHandle, job: u32, film: &Path, paths: Vec<String>) {
    held(&app.state::<WaitingState>().now).insert(job, (film.to_owned(), paths));
}

/// The job is over. What lies on a card or a disk that is gone still waits.
pub(crate) fn finished(app: &AppHandle, job: u32, film: &Path, paths: &[String]) {
    held(&app.state::<WaitingState>().now).remove(&job);
    let (app, film, mut paths) = (app.clone(), film.to_owned(), paths.to_vec());
    // Aside, because a server that is switched off answers slowly.
    std::thread::spawn(move || {
        paths.retain(|path| Path::new(path).exists());
        change(&app, |list| take(list, &film, &paths));
    });
}

/// The job was cut short because another film was opened: its videos wait.
pub(crate) fn interrupted(app: &AppHandle, job: u32) {
    held(&app.state::<WaitingState>().now).remove(&job);
}

/// The person does not want them any more.
pub(crate) fn forget(app: &AppHandle, job: u32) {
    let gone = held(&app.state::<WaitingState>().now).remove(&job);
    if let Some((film, paths)) = gone {
        change(app, |list| take(list, &film, &paths));
    }
}

/// Videos and folders the open film still waits for and that are there. Those
/// on their way right now are left out.
#[tauri::command]
#[specta::specta]
pub async fn film_waiting(app: AppHandle) -> Result<Vec<String>, ApiError> {
    aside(move || {
        let film = with_project(&app.state::<AppState>(), |p| Ok(p.path.clone()))?;
        let (Some(film), Some(file)) = (film, file(&app)) else {
            return Ok(Vec::new());
        };
        let state = app.state::<WaitingState>();
        let on_the_way: Vec<String> = held(&state.now)
            .values()
            .filter(|(of, _)| *of == film)
            .flat_map(|(_, paths)| paths.clone())
            .collect();
        let mut paths = read(&file).remove(&film).unwrap_or_default();
        paths.retain(|path| !on_the_way.contains(path) && Path::new(path).exists());
        Ok(paths)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_was_taken_in_stops_waiting() {
        let (one, two) = (Path::new("one.json"), Path::new("two.json"));
        let paths = |names: &[&str]| names.iter().map(|n| (*n).to_owned()).collect::<Vec<_>>();
        let mut list = List::new();
        add(&mut list, one, &paths(&["a", "b"]));
        add(&mut list, one, &paths(&["b", "c"]));
        add(&mut list, two, &paths(&["a"]));
        assert_eq!(list[one], ["a", "b", "c"]);
        take(&mut list, one, &paths(&["a", "c"]));
        assert_eq!(
            (list[one].clone(), list[two].clone()),
            (paths(&["b"]), paths(&["a"]))
        );
    }
}
