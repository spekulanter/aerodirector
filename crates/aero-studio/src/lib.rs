//! Everything the app and an AI director share when they work on a film.
//!
//! The project itself stays with the host (it owns saving, undo and the
//! screen). This crate looks at the footage, listens to the music, makes film
//! plans, renders the exact preview and checks the result. It never changes a
//! source file and its replies never contain a path.

mod accents;
mod belongs;
mod cards;
mod catalogue;
mod checks;
mod colours;
mod follow;
mod footage;
mod graphics;
mod inspire;
mod intros;
mod making;
mod music;
mod own_intros;
mod own_titles;
mod sheets;
mod sounds;
mod story;
mod subject;
mod taste;
mod video;

pub use accents::AccentCard;
pub use belongs::{Origin, film_key, own_key};
pub use cards::{ActCard, FootageCards, ShotCard, TemplateCard, TrackCard};
pub use catalogue::{Drone, Quality, ReadyFile, offered_files, ready_files};
pub use checks::{Check, check_film, shot_of};
pub use colours::Matching;
pub use footage::Footage;
pub use graphics::Held;
pub use inspire::Draw;
pub use intros::{EdgeOrder, Intro, IntroCard, OwnCard, ReadyEdges, Room, SizeCard, ready_id};
pub use making::{FilmBase, FilmOrder, MusicChoice, TemplateChoice};
pub use music::{MusicError, Recipe, Track, store_in_library};
pub use own_intros::{IntroAbout, IntroTrouble, NamePlace};
pub use own_titles::OwnTitle;
pub use sheets::Picture;
pub use sounds::{
    SoundCard, SoundIdea, Tie, film_graph, next_sound_id, place_at, sound_from, sound_name,
};
pub use story::{FilmView, music_begins, view_for_music};
pub use subject::Cut;
pub use taste::{
    Finding, Left, OWN_STYLE, TasteCard, TasteFilm, TasteFinding, TasteTrouble, TasteWish,
};
pub use video::{FilmVideo, VideoError};

use std::path::{Path, PathBuf};

/// Folders and programs the studio works with.
#[derive(Clone, Debug)]
pub struct Places {
    pub ffmpeg: PathBuf,
    /// Files the studio can make again.
    pub cache: PathBuf,
    /// Music library.
    pub music: PathBuf,
    /// Sound library: what happens in the picture and the air around it.
    pub sounds: PathBuf,
    /// Templates made by the person or an AI.
    pub templates: PathBuf,
    /// File with the titles the person saved.
    pub titles: PathBuf,
    /// What is known of the person's taste.
    pub taste: PathBuf,
    /// Ready-made openings and closings that films use. Films keep pointing
    /// here, so this is no cache.
    pub intros: PathBuf,
    /// Videos of the built-in openings and closings the person wants to have.
    pub ready: PathBuf,
}

pub struct Studio {
    places: Places,
    footage: footage::Desk,
    video: video::Room,
    intros: intros::Shelf,
    /// Held while the taste is changed.
    taste: std::sync::Mutex<()>,
}

impl Studio {
    pub fn new(places: Places) -> Self {
        Self {
            places,
            footage: footage::Desk::default(),
            video: video::Room::default(),
            intros: intros::Shelf::default(),
            taste: std::sync::Mutex::default(),
        }
    }

    pub fn places(&self) -> &Places {
        &self.places
    }

    fn ffmpeg(&self) -> aero_analysis::Ffmpeg<'_> {
        aero_analysis::Ffmpeg {
            program: &self.places.ffmpeg,
            cancel: None,
        }
    }
}

/// A short stable name for something, so cached files match only it.
fn fingerprint(parts: &[&str]) -> String {
    // FNV-1a, 64 bits, twice with different starts.
    let hash = |start: u64| {
        parts
            .iter()
            .flat_map(|p| p.bytes().chain([0]))
            .fold(start, |h, b| {
                (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01B3)
            })
    };
    format!(
        "{:016x}{:016x}",
        hash(0xCBF2_9CE4_8422_2325),
        hash(0x9AE1_6A3B_2F90_404F)
    )
}

/// The same file with the same content, as far as size and time tell.
fn file_fingerprint(path: &Path) -> String {
    let about = std::fs::metadata(path).ok();
    let size = about.as_ref().map_or(0, std::fs::Metadata::len);
    let time = about
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos());
    fingerprint(&[
        &path.to_string_lossy(),
        &size.to_string(),
        &time.to_string(),
    ])
}
