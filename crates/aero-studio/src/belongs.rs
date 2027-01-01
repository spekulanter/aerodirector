//! Which film the app made music and sounds for. A new film begins without
//! what was made for the others; songs of the person belong to all of them.

use crate::{Studio, music::is_music_name};
use aero_api::ProjectSession;
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum Origin {
    /// Brought by the person.
    #[default]
    Own,
    /// Made for the open film.
    ThisFilm,
    /// Made for another film, or before films were remembered.
    OtherFilm,
}

/// Where the open film keeps the name its music is remembered under.
const KEY: &str = "key";
/// Notes of a library lie in this folder beside its files.
const NOTES: &str = ".made";

/// The name what is made for this film is remembered under.
pub fn film_key(session: &ProjectSession) -> Option<String> {
    session
        .ui_state()
        .get(KEY)
        .and_then(|k| k.as_str())
        .filter(|k| is_key(k))
        .map(str::to_owned)
}

fn is_key(key: &str) -> bool {
    (1..=40).contains(&key.len()) && key.chars().all(|c| c.is_ascii_alphanumeric())
}

/// The same, and a new one for a film without it. True when the film changed
/// and has to be saved.
pub fn own_key(session: &mut ProjectSession) -> (String, bool) {
    if let Some(key) = film_key(session) {
        return (key, false);
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(1, |d| d.as_nanos());
    let key = format!("f{now:x}");
    let mut ui = session.ui_state().clone();
    if !ui.is_object() {
        ui = serde_json::json!({});
    }
    ui[KEY] = key.clone().into();
    session.set_ui_state(ui);
    (key, true)
}

/// Whether the app or an AI made this file, by its name.
fn made_here(name: &str) -> bool {
    ["(GPT)", "(ElevenLabs)", "(appka)"]
        .iter()
        .any(|maker| name.contains(maker))
        || ["aero-", "generated-", "creative-"]
            .iter()
            .any(|start| name.starts_with(start))
}

fn note(library: &Path, name: &str) -> PathBuf {
    library.join(NOTES).join(format!("{name}.films"))
}

fn films_of(library: &Path, name: &str) -> Vec<String> {
    std::fs::read_to_string(note(library, name))
        .map(|text| text.lines().map(str::to_owned).collect())
        .unwrap_or_default()
}

/// Without the note it is only shown among those of other films.
fn remember(library: &Path, name: &str, film: &str) {
    if !is_music_name(name) || !is_key(film) {
        return;
    }
    let mut films = films_of(library, name);
    if films.iter().any(|f| f == film) {
        return;
    }
    films.push(film.to_owned());
    let _ = std::fs::create_dir_all(library.join(NOTES));
    let _ = std::fs::write(note(library, name), films.join("\n"));
}

fn origin(library: &Path, name: &str, film: Option<&str>) -> Origin {
    let films = films_of(library, name);
    if film.is_some_and(|film| films.iter().any(|f| f == film)) {
        Origin::ThisFilm
    } else if !films.is_empty() || made_here(name) {
        Origin::OtherFilm
    } else {
        Origin::Own
    }
}

impl Studio {
    /// Remember that this track was made for, or is used in, a film.
    pub fn music_is_for(&self, name: &str, film: &str) {
        remember(&self.places().music, name, film);
    }

    pub fn sound_is_for(&self, name: &str, film: &str) {
        remember(&self.places().sounds, name, film);
    }

    pub fn music_origin(&self, name: &str, film: Option<&str>) -> Origin {
        origin(&self.places().music, name, film)
    }

    pub fn sound_origin(&self, name: &str, film: Option<&str>) -> Origin {
        origin(&self.places().sounds, name, film)
    }

    /// Tracks of the library that play in the film now.
    pub fn music_in(&self, session: &ProjectSession) -> Vec<String> {
        let Some(music) = session.background_music() else {
            return Vec::new();
        };
        let parts = music
            .shape
            .parts
            .iter()
            .filter_map(|p| p.file_path.as_ref());
        std::iter::once(&music.file_path)
            .chain(parts)
            .filter(|path| path.parent() == Some(&self.places().music))
            .filter_map(|path| Some(path.file_name()?.to_str()?.to_owned()))
            .collect()
    }

    /// The film's name for its music. What plays in a film from before this
    /// was remembered, and was made by the app, is remembered now. True when
    /// the film has to be saved.
    pub fn settle(&self, session: &mut ProjectSession) -> (Option<String>, bool) {
        let made: Vec<String> = self
            .music_in(session)
            .into_iter()
            .filter(|name| self.music_origin(name, None) != Origin::Own)
            .collect();
        if made.is_empty() {
            return (film_key(session), false);
        }
        let (film, new) = own_key(session);
        for name in &made {
            self.music_is_for(name, &film);
        }
        (Some(film), new)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let folder =
            std::env::temp_dir().join(format!("aero-belongs-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }

    #[test]
    fn what_was_made_belongs_to_its_films() {
        let folder = folder("films");
        let library = folder.as_path();
        let at = |name: &str, film: &str| origin(library, name, Some(film));
        // A song of the person is there for every film.
        assert_eq!(at("leto.mp3", "f1"), Origin::Own);
        assert_eq!(origin(library, "leto.mp3", None), Origin::Own);
        // Made before films were remembered.
        for old in [
            "Jar (GPT).wav",
            "Jar (GPT)-2.wav",
            "aero-calm-80bpm-60s-1.wav",
        ] {
            assert_eq!(at(old, "f1"), Origin::OtherFilm, "{old}");
        }
        remember(library, "Jar (GPT).wav", "f1");
        remember(library, "Jar (GPT).wav", "f2");
        remember(library, "Jar (GPT).wav", "f2");
        assert_eq!(at("Jar (GPT).wav", "f1"), Origin::ThisFilm);
        assert_eq!(at("Jar (GPT).wav", "f2"), Origin::ThisFilm);
        assert_eq!(at("Jar (GPT).wav", "f3"), Origin::OtherFilm);
        assert_eq!(films_of(library, "Jar (GPT).wav").len(), 2);
        // A score an AI wrote has a plain name.
        remember(library, "calm-flight.wav", "f1");
        assert_eq!(at("calm-flight.wav", "f2"), Origin::OtherFilm);
    }

    #[test]
    fn only_names_inside_the_library_are_remembered() {
        let folder = folder("names");
        for (name, film) in [
            ("../x.wav", "f1"),
            ("x.exe", "f1"),
            ("x.wav", "a/b"),
            ("x.wav", ""),
        ] {
            remember(&folder, name, film);
        }
        assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 0);
    }
}
