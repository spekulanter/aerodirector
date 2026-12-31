//! The person's taste on the screen: films to learn from and what was learnt.

use aero_studio::{TasteCard, TasteTrouble, TasteWish};
use std::path::Path;
use tauri::{AppHandle, Manager};

use super::{
    ApiError, AppState, autosave,
    film::{aside, fail, with_project},
    mcp,
};

fn refused(trouble: TasteTrouble) -> ApiError {
    let (code, message) = match trouble {
        TasteTrouble::Unreadable => ("taste_unreadable", "the video cannot be read"),
        TasteTrouble::TooLong => (
            "taste_too_long",
            "a film to learn from has at most 20 minutes",
        ),
        TasteTrouble::NoCuts => ("taste_no_cuts", "the film has too few cuts to learn from"),
        TasteTrouble::Known => ("taste_known", "this film is known already"),
        TasteTrouble::TooMany => ("taste_too_many", "30 films are enough"),
        TasteTrouble::Disk => ("taste_failed", "the folder cannot be written"),
    };
    fail(code, message)
}

fn shown(app: &AppHandle, card: TasteCard) -> TasteCard {
    for film in &card.films {
        let _ = app.asset_protocol_scope().allow_file(&film.picture);
    }
    card
}

#[tauri::command]
#[specta::specta]
pub async fn taste_now(app: AppHandle) -> Result<TasteCard, ApiError> {
    aside(move || {
        let card = mcp::studio(&app)?.taste_card();
        Ok(shown(&app, card))
    })
    .await
}

/// Watch a finished film. It takes as long as reading the whole file.
#[tauri::command]
#[specta::specta]
pub async fn taste_learn(app: AppHandle, path: String) -> Result<TasteCard, ApiError> {
    aside(move || {
        let card = mcp::studio(&app)?
            .learn_from(Path::new(&path))
            .map_err(refused)?;
        Ok(shown(&app, card))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn taste_set(app: AppHandle, wish: TasteWish) -> Result<TasteCard, ApiError> {
    aside(move || {
        let card = mcp::studio(&app)?.set_taste(wish).map_err(refused)?;
        Ok(shown(&app, card))
    })
    .await
}

/// Forget one film, or without a number everything.
#[tauri::command]
#[specta::specta]
pub async fn taste_forget(app: AppHandle, film: Option<u32>) -> Result<TasteCard, ApiError> {
    aside(move || {
        let card = mcp::studio(&app)?.forget_taste(film).map_err(refused)?;
        Ok(shown(&app, card))
    })
    .await
}

/// The person exports the film: what they kept and changed says what they like.
pub(crate) fn film_is_good(app: &AppHandle) {
    let Ok(studio) = mcp::studio(app) else {
        return;
    };
    // An export never waits for this or fails because of it.
    let _ = with_project(&app.state::<AppState>(), |project| {
        if studio.film_is_good(&mut project.session) {
            autosave(project)?;
        }
        Ok(())
    });
}
