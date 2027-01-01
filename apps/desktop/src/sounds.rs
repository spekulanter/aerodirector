//! Sounds of the film: the library, what an AI suggests, having them made and
//! the finished mix the player plays.
//!
//! An AI only suggests. The person chooses, then the sounds are made and put
//! where they belong as one undo step.

use std::{
    path::Path,
    sync::{Arc, Mutex},
};

use aero_ai::helpers::codex::{self, SoundOrder};
use aero_api::{EditRequest, ProjectSession};
use aero_core::sound::Sound;
use aero_mcp::{AeroMcp, EditIdea, Ideas};
use aero_studio::{AccentCard, SoundCard, SoundIdea, Studio, Tie, next_sound_id, sound_from};
use serde::Serialize;
use specta::Type;
use tauri::{AppHandle, Emitter, Manager};

use super::{
    ApiError, AppState, autosave,
    crew::{self, CrewState},
    film::{FilmScreen, aside, fail, screen_of, with_project},
    jobs,
    mcp::{self, DesktopHost},
};

/// Sounds made with one request.
const MOST_MADE: usize = 8;

/// What was suggested for the open film and is still on offer.
#[derive(Default)]
struct Offer {
    epoch: u64,
    sounds: Vec<SoundIdea>,
    edits: Vec<(u32, EditIdea)>,
    next: u32,
}

#[derive(Default)]
pub struct IdeasState(Mutex<Offer>);

/// A change of the film the person may take or leave.
#[derive(Serialize, Type)]
pub struct EditCard {
    pub id: u32,
    pub title: String,
    pub why: String,
}

#[derive(Serialize, Type)]
pub struct IdeasCard {
    pub sounds: Vec<SoundIdea>,
    pub edits: Vec<EditCard>,
}

/// The ideas for the film that is open now.
fn with_offer<T>(app: &AppHandle, work: impl FnOnce(&mut Offer) -> T) -> Result<T, ApiError> {
    let epoch = with_project(&app.state::<AppState>(), |p| Ok(p.epoch))?;
    let state = app.state::<IdeasState>();
    let mut offer = state.0.lock().map_err(|_| fail("internal", "ideas"))?;
    if offer.epoch != epoch {
        *offer = Offer {
            epoch,
            ..Offer::default()
        };
    }
    Ok(work(&mut offer))
}

pub(crate) fn offer(app: &AppHandle, ideas: Ideas) -> Result<(), ApiError> {
    with_offer(app, |offer| match ideas {
        Ideas::Sounds(sounds) => offer.sounds = sounds,
        Ideas::Edits(edits) => {
            let first = offer.next;
            offer.edits = (first..).zip(edits).collect();
            offer.next = first + u32::try_from(offer.edits.len()).unwrap_or(0);
        }
    })?;
    let _ = app.emit("ideas-changed", ());
    Ok(())
}

/// Suggested changes while somebody only advises the director: they are for the
/// director, who mends the film at once. The person keeps what was on offer.
pub(crate) fn advice_apart<T>(app: &AppHandle, work: impl FnOnce() -> T) -> T {
    let before = with_offer(app, |offer| std::mem::take(&mut offer.edits)).unwrap_or_default();
    let done = work();
    let _ = with_offer(app, |offer| offer.edits = before);
    let _ = app.emit("ideas-changed", ());
    done
}

#[tauri::command]
#[specta::specta]
pub fn ideas(app: AppHandle) -> Result<IdeasCard, ApiError> {
    with_offer(&app, |offer| IdeasCard {
        sounds: offer.sounds.clone(),
        edits: offer
            .edits
            .iter()
            .map(|(id, e)| EditCard {
                id: *id,
                title: e.title.clone(),
                why: e.why.clone(),
            })
            .collect(),
    })
}

/// Leave everything as it is: one suggested change, or all suggested sounds.
#[tauri::command]
#[specta::specta]
pub fn ideas_drop(app: AppHandle, edit: Option<u32>) -> Result<(), ApiError> {
    with_offer(&app, |offer| match edit {
        Some(id) => offer.edits.retain(|(i, _)| *i != id),
        None => offer.sounds.clear(),
    })
}

/// Do what was suggested, as one undo step.
#[tauri::command]
#[specta::specta]
pub async fn idea_use(app: AppHandle, edit: u32) -> Result<FilmScreen, ApiError> {
    aside(move || {
        let steps = with_offer(&app, |offer| {
            let found = offer.edits.iter().find(|(id, _)| *id == edit);
            found.map(|(_, e)| e.steps.clone())
        })?
        .ok_or_else(|| fail("gone", "this suggestion is no longer there"))?;
        AeroMcp::new(Arc::new(DesktopHost::new(&app)))
            .call_tool("edit_film", serde_json::json!({ "steps": steps }))
            .map_err(|why| fail("idea_failed", why))?;
        with_offer(&app, |offer| offer.edits.retain(|(id, _)| *id != edit))?;
        with_project(&app.state::<AppState>(), |project| screen_of(project))
    })
    .await
}

const FINDER: &str = "You find what makes a sound in a silent drone film. You work only through the AeroDirector tools and change nothing yourself.

Read guide \"sounds\" and get_project. Look at the whole film in parts of about seven seconds with look_at_film (up to 30 pictures each), so that you see when something passes, bursts or splashes. Then call suggest_sounds exactly once with what is worth hearing: at most ten, the most useful first, an ambience for every place and the clear events. Leave out what the film already has in `sounds` and the ready-made opening and closing. If nothing can be heard there, suggest a fitting ambience only.

Names are in Slovak, two to four words. Then answer with one short sentence in Slovak.";

const TUNER: &str = "You improve the music of a short drone film. You see the film and know the tempo, length and high point of its music; you hear it only when its sound is attached, and then you judge by ear. You work only through the AeroDirector tools and change nothing yourself.

Read guide \"music\", get_project and list_music, and look at the film. Then call suggest_edits exactly once with two to four changes of the music only, each useful by itself on the film as it is now: another start so that the high point meets the best shot, a quieter or louder part, a short pause before the high point, longer fades, a fitting track of the library for a part. Exact times in the steps, no other changes of the film.

Titles and reasons are in Slovak, plain words, with the second of the film. Then answer with one short sentence in Slovak.";

/// Let the director look for one kind of ideas. They come with `ideas-changed`.
fn look_for(app: &AppHandle, role: &str, wish: &str) -> Result<String, ApiError> {
    let state = app.state::<CrewState>();
    let (_seat, stop) = crew::sit(&state)?;
    let director = crew::stored(app).unwrap_or_default().director;
    let wish: String = wish.trim().chars().take(1000).collect();
    let text = if wish.is_empty() {
        "Go.".to_owned()
    } else {
        format!("The person adds: {wish}")
    };
    let task = crew::Task {
        role,
        text: &text,
        thread: None,
        only_looking: true,
    };
    let (reply, _) = crew::ask(app, &director, &task, &stop)?;
    Ok(reply)
}

/// Let the AI look through the film for what can be heard.
#[tauri::command]
#[specta::specta]
pub async fn crew_find_sounds(app: AppHandle, wish: String) -> Result<String, ApiError> {
    aside(move || look_for(&app, FINDER, &wish)).await
}

/// Let the AI suggest changes of the music.
#[tauri::command]
#[specta::specta]
pub async fn crew_tune_music(app: AppHandle, wish: String) -> Result<String, ApiError> {
    aside(move || look_for(&app, TUNER, &wish)).await
}

/// Have the chosen sounds made and put into the film. Returns a job.
#[tauri::command]
#[specta::specta]
pub fn crew_make_sounds(app: AppHandle, wanted: Vec<SoundIdea>) -> Result<u32, ApiError> {
    make(&app, wanted)
}

pub(crate) fn make(app: &AppHandle, wanted: Vec<SoundIdea>) -> Result<u32, ApiError> {
    let fine = |idea: &SoundIdea| {
        (1000..=60_000).contains(&idea.length_ms)
            && (1..=400).contains(&idea.description.trim().chars().count())
            && !idea.name.trim().is_empty()
    };
    if wanted.is_empty() || wanted.len() > MOST_MADE || !wanted.iter().all(fine) {
        return Err(fail("invalid_sound", "one to eight sounds of 1 to 60 s"));
    }
    if codex::program().is_none() {
        return Err(crew::api_error(aero_ai::helpers::Trouble::Missing));
    }
    let studio = mcp::studio(app)?;
    let epoch = with_project(&app.state::<AppState>(), |p| Ok(p.epoch))?;
    let film = crate::music_wish::film_of(app)?;
    let shop = crew::workshop("sounds")?;
    let handle = app.clone();
    jobs::start_making(app, jobs::JobKind::Sounds, move |stop| {
        let shop = shop.open()?;
        let orders: Vec<SoundOrder> = wanted
            .iter()
            .map(|idea| SoundOrder {
                description: idea
                    .description
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" "),
                seconds: idea.length_ms.div_ceil(1000),
                air: idea.tie != Tie::Moment,
            })
            .collect();
        let files = codex::make_sounds(&orders, &shop.0, stop).map_err(crew::api_error)?;
        let made: Vec<(SoundIdea, SoundCard)> = wanted
            .iter()
            .zip(files)
            .filter_map(|(idea, file)| {
                let name = format!("{} (GPT)", crew::plain_name(&idea.name, "Zvuk"));
                let card = studio.keep_made_sound(&file?, &name, idea.tie).ok()?;
                studio.sound_is_for(&card.file, &film);
                Some((idea.clone(), card))
            })
            .collect();
        if made.is_empty() {
            return Err(fail("music_failed", "no sound came"));
        }
        with_project(&handle.state::<AppState>(), |project| {
            if project.epoch != epoch {
                // They stay in the library.
                return Err(fail("job_cancelled", "another film is open"));
            }
            put(&mut project.session, &made)?;
            autosave(project)
        })?;
        let took: Vec<u32> = made.iter().map(|(idea, _)| idea.id).collect();
        with_offer(&handle, |offer| {
            offer.sounds.retain(|s| {
                !(took.contains(&s.id) && made.iter().any(|(idea, _)| idea.name == s.name))
            });
        })?;
        let _ = handle.emit("project-changed", ());
        let _ = handle.emit("ideas-changed", ());
        let missing = wanted.len() - made.len();
        Ok(jobs::Made {
            name: None,
            warning: (missing > 0).then(|| format!("{missing} of {} did not come", wanted.len())),
        })
    })
}

/// Put sounds into the film as one step.
fn put(session: &mut ProjectSession, made: &[(SoundIdea, SoundCard)]) -> Result<(), ApiError> {
    let mut sounds: Vec<Sound> = session.sounds().to_vec();
    for (idea, card) in made {
        let id = next_sound_id(&sounds);
        sounds.push(sound_from(card, id, &idea.name, idea.place, idea.db_tenths));
    }
    let now = session.revision_state().revision;
    session.apply(now, EditRequest::SetSounds { sounds })?;
    Ok(())
}

// ---- The library

fn allow(app: &AppHandle, path: &Path) {
    let _ = app.asset_protocol_scope().allow_file(path);
}

/// The sounds the person has.
#[tauri::command]
#[specta::specta]
pub async fn sound_library(app: AppHandle) -> Result<Vec<SoundCard>, ApiError> {
    aside(move || {
        let film = with_project(&app.state::<AppState>(), |p| {
            Ok(aero_studio::film_key(&p.session))
        })
        .unwrap_or_default();
        let sounds = mcp::studio(&app)?.sounds(film.as_deref());
        sounds.iter().for_each(|s| allow(&app, &s.path));
        Ok(sounds)
    })
    .await
}

/// The sounds of the edit: whooshes, risers and hits the app makes itself.
#[tauri::command]
#[specta::specta]
pub async fn accent_library(app: AppHandle) -> Result<Vec<AccentCard>, ApiError> {
    aside(move || {
        let accents = mcp::studio(&app)?
            .accents()
            .map_err(|e| fail("accents_failed", e))?;
        accents.iter().for_each(|a| allow(&app, &a.sound.path));
        Ok(accents)
    })
    .await
}

/// Copy sounds into the library. The originals are only read.
#[tauri::command]
#[specta::specta]
pub async fn sound_add(app: AppHandle, paths: Vec<String>) -> Result<Vec<String>, ApiError> {
    aside(move || {
        let studio: Arc<Studio> = mcp::studio(&app)?;
        paths
            .iter()
            .map(|p| {
                studio
                    .add_sound(Path::new(p))
                    .map_err(|e| fail("music_failed", e.to_string()))
            })
            .collect()
    })
    .await
}

/// Everything under the film as one file for the player.
#[derive(Serialize, Type)]
pub struct FilmSound {
    pub path: String,
    /// Files that are gone or cannot be read; the rest is heard without them.
    pub missing: u32,
}

/// The finished mix of the film, or nothing when one plain track is all there
/// is to hear.
#[tauri::command]
#[specta::specta]
pub async fn film_sound(app: AppHandle) -> Result<Option<FilmSound>, ApiError> {
    aside(move || {
        let session = with_project(&app.state::<AppState>(), |p| Ok(p.session.clone()))?;
        let mix = mcp::studio(&app)?
            .film_sound(&session)
            .map_err(|e| fail("sound_failed", e.to_string()))?;
        Ok(mix.map(|(path, missing)| {
            allow(&app, &path);
            FilmSound {
                path: path.to_string_lossy().into_owned(),
                missing,
            }
        }))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_ai_is_told_only_to_suggest() {
        for role in [FINDER, TUNER] {
            assert!(role.contains("change nothing yourself") && role.contains("exactly once"));
        }
        assert!(FINDER.contains("suggest_sounds") && TUNER.contains("suggest_edits"));
    }
}
